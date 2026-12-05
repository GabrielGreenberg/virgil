// @vitest-environment jsdom
/**
 * TASK 529 — the door's own contract, plus the CENSUS.
 *
 * The leg with teeth here is the CENSUS. The door was never the part that could
 * misbehave; a FIELD that never asks it is — and such a field type-checks
 * perfectly, renders perfectly, and looks correct on screen (the revert flush
 * wins the RENDER even while the commit has already fired with the typed
 * value), so it is invisible to every behavioural test of the door.
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { useState } from "react";
import {
  commitLiveValue,
  useFieldEditSession,
} from "@/lib/field-edit-session";
import { strip, tagAround, trackedFiles } from "./_source-scan";

afterEach(cleanup);

const REPO = path.resolve(__dirname, "../../..");

/* ── The mechanism, driven ───────────────────────────────────────── */

function Field({
  log,
  useDoor,
}: {
  log: string[];
  useDoor: boolean;
}) {
  const [draft, setDraft] = useState("40");
  const session = useFieldEditSession();
  const commit = () => log.push(`commit:${draft}`);
  return (
    <input
      data-testid="f"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => (useDoor ? session.commit(commit) : commit())}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        log.push("esc:begin");
        if (useDoor) {
          session.cancel(e.currentTarget, () => setDraft("40"));
        } else {
          setDraft("40");
          (e.currentTarget as HTMLInputElement).blur();
        }
        log.push("esc:end");
      }}
    />
  );
}

function typeThenEscape(useDoor: boolean) {
  const log: string[] = [];
  const { getByTestId } = render(<Field log={log} useDoor={useDoor} />);
  const el = getByTestId("f") as HTMLInputElement;
  el.focus();
  fireEvent.change(el, { target: { value: "80" } });
  fireEvent.keyDown(el, { key: "Escape" });
  return { log, value: el.value };
}

describe("the mechanism this door exists for", () => {
  // The CANARY. Without the door, `.blur()` inside the keydown dispatches
  // `focusout` synchronously and the commit runs BETWEEN the two halves of the
  // cancel branch, reading the TYPED value — while the rendered value is the
  // reverted one. If this ever stops holding, every defect leg in this task
  // becomes unfalsifiable and would pass for the wrong reason.
  it("un-doored: the commit fires INSIDE the keydown with the value being cancelled — and the box still shows the reverted one", () => {
    const { log, value } = typeThenEscape(false);
    expect(log).toEqual(["esc:begin", "commit:80", "esc:end"]);
    expect(value).toBe("40"); // ← why a rendered-value assertion cannot catch this
  });

  it("doored: the cancel is visible to that same synchronous commit, so nothing commits", () => {
    const { log, value } = typeThenEscape(true);
    expect(log).toEqual(["esc:begin", "esc:end"]);
    expect(value).toBe("40");
  });
});

describe("the OTHER ending — one Enter is one commit", () => {
  function EnterField({ log, useDoor }: { log: string[]; useDoor: boolean }) {
    const [draft, setDraft] = useState("40");
    const session = useFieldEditSession();
    const commit = () => log.push(`commit:${draft}`);
    return (
      <input
        data-testid="f"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => (useDoor ? session.commit(commit) : commit())}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          if (useDoor) {
            session.commitAndBlur(e.currentTarget, commit);
          } else {
            commit();
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
      />
    );
  }
  function typeThenEnter(useDoor: boolean) {
    const log: string[] = [];
    const { getByTestId } = render(<EnterField log={log} useDoor={useDoor} />);
    const el = getByTestId("f") as HTMLInputElement;
    el.focus();
    fireEvent.change(el, { target: { value: "80" } });
    fireEvent.keyDown(el, { key: "Enter" });
    return log;
  }

  // The second CANARY. `commit(); blur();` runs the commit and then the blur's
  // own `onBlur` runs it AGAIN from the identical stale closure — which is how
  // one Enter dispatched two document transactions at three sites.
  it("un-doored: the explicit commit and the blur's commit BOTH fire", () => {
    expect(typeThenEnter(false)).toEqual(["commit:80", "commit:80"]);
  });

  it("doored: exactly one", () => {
    expect(typeThenEnter(true)).toEqual(["commit:80"]);
  });

  it("commitAndBlur still commits when the element never had focus", () => {
    // `blur()` is a no-op on an unfocused element, so a field whose Enter
    // relied on the blur to commit would silently commit NOTHING there. The
    // door commits explicitly, which is why it takes `run` rather than just
    // blurring.
    const log: string[] = [];
    const { getByTestId } = render(<EnterField log={log} useDoor />);
    const el = getByTestId("f") as HTMLInputElement;
    fireEvent.change(el, { target: { value: "80" } });
    fireEvent.keyDown(el, { key: "Enter" }); // never focused
    expect(log).toEqual(["commit:80"]);
  });
});

describe("the cancel window is bounded by the blur", () => {
  it("a cancel whose blur never lands cannot swallow a LATER commit", () => {
    const log: string[] = [];
    function Probe() {
      const s = useFieldEditSession();
      return (
        <>
          {/* cancel with no element at all — the blur cannot happen */}
          <button data-testid="c" onClick={() => s.cancel(null)} />
          <button data-testid="k" onClick={() => s.commit(() => log.push("ran"))} />
          <span data-testid="flag">{String(s.isEnding())}</span>
        </>
      );
    }
    const { getByTestId } = render(<Probe />);
    fireEvent.click(getByTestId("c"));
    expect(getByTestId("flag").textContent).toBe("false");
    fireEvent.click(getByTestId("k"));
    expect(log).toEqual(["ran"]); // not swallowed
  });

  it("the flag is cleared even when the revert throws", () => {
    const s: { current: ReturnType<typeof useFieldEditSession> | null } = { current: null };
    function Probe() {
      s.current = useFieldEditSession();
      return null;
    }
    render(<Probe />);
    expect(() =>
      s.current!.cancel(null, () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(s.current!.isEnding()).toBe(false);
    expect(s.current!.commit(() => {})).toBe(true);
  });
});

describe("commit REPORTS whether it ran", () => {
  it("true when it ran, false when a cancel is in flight", () => {
    const seen: boolean[] = [];
    function Probe() {
      const s = useFieldEditSession();
      return (
        <>
          <button
            data-testid="plain"
            onClick={() => seen.push(s.commit(() => {}))}
          />
          <button
            data-testid="during"
            onClick={() =>
              s.cancel(null, () => seen.push(s.commit(() => {})))
            }
          />
        </>
      );
    }
    const { getByTestId } = render(<Probe />);
    fireEvent.click(getByTestId("plain"));
    fireEvent.click(getByTestId("during"));
    expect(seen).toEqual([true, false]);
  });
});

describe("commitLiveValue — the liveness half", () => {
  it("REFUSES on a dead element rather than writing a default", () => {
    const apply = vi.fn();
    expect(commitLiveValue(null, apply)).toBe(false);
    expect(commitLiveValue(undefined, apply)).toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });

  it("runs with the element's LIVE value", () => {
    const el = document.createElement("input");
    el.value = "hello";
    const apply = vi.fn();
    expect(commitLiveValue(el, apply)).toBe(true);
    expect(apply).toHaveBeenCalledWith("hello");
  });

  it("reads the value at CALL time, not at capture time", () => {
    const el = document.createElement("input");
    el.value = "before";
    let seen = "";
    commitLiveValue(el, (v) => { seen = v; });
    expect(seen).toBe("before");
    el.value = "after";
    commitLiveValue(el, (v) => { seen = v; });
    expect(seen).toBe("after");
  });
});

/* ── CENSUS ──────────────────────────────────────────────────────── */

/** The region of a JSX element that carries an `onKeyDown={...}` — from the
 *  attribute to that handler's balanced close. Deliberately per HANDLER, not
 *  per FILE: `panel-primitives.tsx` holds several fields, so a file-scoped
 *  question lets one compliant field excuse a drifting sibling (the
 *  per-handle granularity `pane-drag-guardrail` earned). */
function keydownHandlers(src: string): { body: string; index: number }[] {
  const out: { body: string; index: number }[] = [];
  const re = /onKeyDown=\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") depth--;
    }
    const attr = src.slice(m.index, i);
    out.push({ body: attr + resolveNamedHandler(src, attr), index: m.index });
  }
  return out;
}

/* ── Named handlers are READ, not skipped (task 1094) ─────────────────────
 *
 * Every leg here reads the text of an `onKeyDown={…}` attribute. When that
 * attribute is a NAME — `onKeyDown={onTextareaKeyDown}` — the text says
 * nothing, and the field was invisible to all three censuses. That is how the
 * todo card's notes box hid: its handler came from `useTabIndent()`, whose
 * Escape BLURS, beside an `onBlur` commit — so Escape SAVED the draft, while
 * the attribute this census read was one identifier long.
 *
 * So a bare identifier is resolved to its declaration in the same file
 * (`const x = …;`, balanced), and a declaration that is a `useTabIndent(` call
 * is resolved one level further, into the hook itself: its own source (the
 * Escape branch that blurs when no `cancel` is given) plus the `cancel:` the
 * call site hands it. The hook's `cancel` is the door; a call that omits it on
 * a blur-commit field reads exactly like a bare `.blur()` in the handler. */
const TAB_INDENT_HOOK = "src/hooks/useTabIndent.ts";
/** Hooks whose RESULT carries a field's keydown handler, read through the same
 *  way `useTabIndent` is. Task 1591: the figure lozenge's label field takes
 *  `onKeyDown={labelEdit.onKeyDown}` from the React adapter of the ONE label
 *  session — without this row the field would silently LEAVE the population
 *  (task 404's rule: a census must not go green by emptying itself). */
const HANDLER_HOOKS: Record<string, string> = {
  useTabIndent: TAB_INDENT_HOOK,
  useLabelEditSession: "src/hooks/useLabelEditSession.ts",
};

function declarationOf(src: string, name: string): string {
  const re = new RegExp(`\\bconst\\s+${name.replace(/\$/g, "\\$")}\\s*(?::[^=]+)?=`);
  const m = re.exec(src);
  if (!m) return "";
  let depth = 0;
  for (let i = m.index + m[0].length; i < src.length; i++) {
    const c = src[i];
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") depth--;
    else if (c === ";" && depth <= 0) return src.slice(m.index, i + 1);
  }
  return src.slice(m.index);
}

function resolveNamedHandler(src: string, attr: string): string {
  const inner = attr.replace(/^onKeyDown=\{/, "").replace(/\}$/, "");
  // Only a handler that is a NAME (possibly behind a `cond ? undefined :`
  // gate) — an inline arrow is already its own text.
  if (/=>|\bfunction\b/.test(inner)) return "";
  let out = "";
  for (const [name] of inner.matchAll(/[A-Za-z_$][\w$]*/g)) {
    const decl = declarationOf(src, name);
    if (!decl) continue;
    out += "\n" + decl;
    for (const [hook, rel] of Object.entries(HANDLER_HOOKS)) {
      if (!new RegExp(`\\b${hook}\\s*(?:<[^>]*>)?\\s*\\(`).test(decl)) continue;
      out += "\n" + strip(readFileSync(path.join(REPO, rel), "utf8"), true);
    }
    if (/\buseTabIndent\s*(?:<[^>]*>)?\s*\(/.test(decl)) {
      const cancel = /\bcancel\s*:\s*([A-Za-z_$][\w$]*)/.exec(decl);
      if (cancel) out += "\n" + declarationOf(src, cancel[1]);
    }
  }
  return out;
}

const HAS_BLUR_COMMIT = /onBlur=/;
/** Ends the session by taking focus off the field — a bare blur, or the door,
 *  which blurs for you. Keyed on the QUESTION ("does this branch end the
 *  session?") rather than on the pre-fix MECHANISM (`.blur()`): keying it on
 *  the mechanism means every site DROPS OUT of the population the moment it is
 *  fixed, so the census would go green by emptying itself (task 404's rule). */
const ENDS_SESSION = /\.blur\(\)|session\.(?:cancel|commitAndBlur)\(/i;
const TAKES_DOOR = /session\.(?:cancel|commitAndBlur)\(/i;

/** Does this keydown treat Escape as its OWN branch?
 *
 *  A handler whose only mention of Escape is `e.key === "Enter" || e.key ===
 *  "Escape"` is not promising a revert — it is saying the two keys mean the
 *  same thing, which for a field that already committed on every keystroke
 *  (`SizeStepper`, `PanelTextSizeRow`) is true and leaves nothing to cancel.
 *  This is the honest discriminator: Escape needs a door only where it means
 *  something DIFFERENT from Enter. */
/** A handler body that names Escape, in production's spelling or a fixture's. */
const NAMES_ESCAPE = /["']Escape["']|isCancelEscape\(/;

function hasDistinctCancel(body: string): boolean {
  // Enter is spelled `isCommitEnter(e)` in production (task 1165's one Enter
  // gate), and Escape `isCancelEscape(e)` app-wide (task 1448, widening task
  // 1188's menu doors); the literals are kept for the fixtures below.
  const ESC = String.raw`(?:["']Escape["']|isCancelEscape\(\w*\))`;
  const ENTER = String.raw`(?:["']Enter["']|isCommitEnter\(\w*\))`;
  const withoutAlias = body
    .replace(new RegExp(`${ENTER}[^;{]*?${ESC}`, "g"), "")
    .replace(new RegExp(`${ESC}[^;{]*?${ENTER}`, "g"), "");
  return new RegExp(ESC).test(withoutAlias);
}

/** Every production site where a keydown's CANCEL branch blurs an element that
 *  also commits on blur. EMPTY — a hit is TAKE-THE-DOOR, never an entry. */
const PERMITTED_UNDOORED_CANCELS: Record<string, string> = {};

function productionSources(): { rel: string; src: string }[] {
  return [...trackedFiles("src", /\.tsx?$/), ...trackedFiles("library", /\.tsx?$/)]
    .filter((abs) => !abs.includes("__tests__") && !abs.includes(".test."))
    .map((abs) => ({
      rel: path.relative(REPO, abs),
      // Comments stripped, string LITERALS kept: the needles (`"Escape"`,
      // `onBlur=`) are quoted text inside JSX attributes, so blanking strings
      // would erase the very thing being grepped — the trap `_source-scan`'s
      // own header records.
      src: strip(readFileSync(abs, "utf8"), true),
    }));
}

function cancellingFields(): { rel: string; doored: boolean }[] {
  const hits: { rel: string; doored: boolean }[] = [];
  for (const { rel, src } of productionSources()) {
    if (!src.includes("onKeyDown={")) continue;
    for (const h of keydownHandlers(src)) {
      if (!hasDistinctCancel(h.body) || !ENDS_SESSION.test(h.body)) continue;
      const tag = tagAround(src, h.index);
      if (!tag || !HAS_BLUR_COMMIT.test(tag)) continue;
      hits.push({ rel, doored: TAKES_DOOR.test(h.body) });
    }
  }
  return hits;
}

describe("CENSUS — a cancelling field takes the door", () => {
  it("no production field cancels with a bare blur beside an onBlur commit", () => {
    const bare = cancellingFields()
      .filter((h) => !h.doored)
      .map((h) => h.rel)
      .filter((rel) => !(rel in PERMITTED_UNDOORED_CANCELS));
    expect([...new Set(bare)]).toEqual([]);
  });

  it("the allowlist is EMPTY — there is no true statement of 'this field cancels but may not say so'", () => {
    expect(Object.keys(PERMITTED_UNDOORED_CANCELS)).toEqual([]);
  });

  it("every member of the population is accounted for, and it is not empty", () => {
    // A census whose population collapsed to zero passes leg 1 for the wrong
    // reason. These six are the whole class, across both silos, and every one
    // takes the door — so leg 1's empty answer is a fact about compliance, not
    // about an empty scan.
    //
    // WIDENED (task 555): `FigureAnnotation` joined the population, and the way
    // it joined is the point. It was NEVER in it before — its Escape already
    // ran a distinct `cancel()`, but that cancel UNMOUNTED the input instead of
    // blurring, and removing a focused element dispatches no `focusout`, so it
    // matched neither half of `ENDS_SESSION`. 529 recorded that whole ~10-site
    // family as correct-today and out of scope. It is a member now because its
    // COMMIT needed the door (an async commit whose confirm steals focus), not
    // because its cancel changed — so the family's own posture is unchanged and
    // pinned below.
    //
    // WIDENED (task 1013): `InlineRenameInput` is the ONE inline-rename field
    // the editor doc tab, the Library tab strip and the Libraries navigator
    // row now render. Its three hand-rolled predecessors cancelled by
    // UNMOUNTING (the editor tab strip sat in the family below; the two
    // Library copies hid from both scans behind a named `handleKeyDown`).
    //
    // WIDENED (task 1094): `TodoRow` — its notes box's keydown is a NAME
    // (`useTabIndent`'s result), which no leg read until named handlers were
    // resolved. Through the hook, Escape blurred beside an `onBlur` commit, so
    // it SAVED the draft; it now hands the hook a `cancel` that takes the door.
    // (`CardTitleInput`, the todo's title, was the other half of that bug — it
    // shares `panel-primitives.tsx` with `CardBodyTitle`, so it is pinned by
    // the per-handler `doored` check below, not by a new row.)
    //
    // HELD (task 1591): `FigureAnnotation`'s keydown now comes from the label
    // session's React adapter (`labelEdit.onKeyDown`); the field stays a
    // member because the resolver reads through `useLabelEditSession`.
    const found = cancellingFields();
    const rels = [...new Set(found.map((h) => h.rel))].sort();
    expect(rels).toEqual([
      "library/components/PagePicker.tsx",
      "src/components/FigureAnnotation.tsx",
      "src/components/FigureBlockNodeView.tsx",
      "src/components/InlineRenameInput.tsx",
      "src/components/SourcePodNodeView.tsx",
      "src/components/panel-primitives.tsx",
      "src/panels/Citations/CitationCard.tsx",
      "src/panels/Todo/TodoRow.tsx",
    ]);
    expect(found.every((h) => h.doored)).toBe(true);
  });

  // CAN-SEE canary, on a SYNTHETIC fixture rather than on a real line: a canary
  // standing on the defect evaporates the moment the defect is drained.
  it("the scan can see the shape it is looking for", () => {
    const fixture = [
      "<input",
      "  value={draft}",
      "  onChange={(e) => setDraft(e.target.value)}",
      "  onBlur={commitDraft}",
      "  onKeyDown={(e) => {",
      '    if (e.key === "Enter") { commitDraft(); e.currentTarget.blur(); }',
      '    else if (e.key === "Escape") { setDraft(prev); e.currentTarget.blur(); }',
      "  }}",
      "/>",
    ].join("\n");
    const hs = keydownHandlers(fixture);
    expect(hs).toHaveLength(1);
    expect(hasDistinctCancel(hs[0].body)).toBe(true);
    expect(ENDS_SESSION.test(hs[0].body)).toBe(true);
    expect(HAS_BLUR_COMMIT.test(tagAround(fixture, hs[0].index) ?? "")).toBe(true);
    expect(TAKES_DOOR.test(hs[0].body)).toBe(false); // ← would be flagged
  });

  // CAN-SEE canary for the shape task 1094 drained: the handler is a NAME
  // bound to `useTabIndent`, whose Escape blurs inside the HOOK. Synthetic, for
  // the same reason as the canary above.
  it("the scan sees a blur-on-Escape delivered by a HOOK, and the hook's cancel as the door", () => {
    const field = (decl: string) =>
      [
        "function Row() {",
        decl,
        "  return (",
        "    <textarea",
        "      value={notes}",
        "      onBlur={commitNotes}",
        "      onKeyDown={onTextareaKeyDown}",
        "    />",
        "  );",
        "}",
      ].join("\n");
    const classify = (src: string) => {
      const hs = keydownHandlers(src);
      expect(hs).toHaveLength(1);
      const h = hs[0];
      expect(hasDistinctCancel(h.body)).toBe(true);
      expect(ENDS_SESSION.test(h.body)).toBe(true);
      expect(HAS_BLUR_COMMIT.test(tagAround(src, h.index) ?? "")).toBe(true);
      return TAKES_DOOR.test(h.body);
    };
    // The pre-1094 todo notes box — would be flagged.
    expect(classify(field("  const onTextareaKeyDown = useTabIndent<HTMLTextAreaElement>();"))).toBe(false);
    // The fixed shape — the hook's `cancel` resolves to the door.
    expect(
      classify(
        field(
          [
            "  const cancelNotes = useCallback((el) => notesSession.cancel(el, () => draft.revert()), []);",
            "  const onTextareaKeyDown = useTabIndent<HTMLTextAreaElement>(undefined, { cancel: cancelNotes });",
          ].join("\n"),
        ),
      ),
    ).toBe(true);
  });

  it("MECHANISM — the hook's Escape ends through the field's cancel when it has one", () => {
    const hook = strip(readFileSync(path.join(REPO, TAB_INDENT_HOOK), "utf8"), true);
    const esc = hook.slice(hook.indexOf("isCancelEscape(e)"));
    expect(esc).toMatch(/if\s*\(cancel\)\s*cancel\(el\)/);
    // The bare blur is the FALLBACK, never unconditional.
    expect(esc).toMatch(/else\s*\(el as HTMLElement\)\.blur\(\)/);
  });

  // The NON-MEMBERS, pinned with their reasons so a later sweep does not
  // "unify" them in and a later tightening does not indict them.
  it("a field with NO cancel branch is out of the population by construction", () => {
    // The hex-color field — Enter blurs, and that is the whole keymap, so there
    // is no cancel to make visible. Byte-unchanged by task 529.
    //
    // RENEGOTIATED IN PLACE (task 532): this leg used to read
    // `PreferenceTree.tsx`, which is where the control lived when 529 shipped.
    // `SmartPreferences` hand-rolled a SECOND copy of the same swatch+hex pair
    // with no draft at all, so the control became a primitive
    // (`HexColorField.tsx`) that both preference surfaces render — and the
    // keydown moved with it. The CLAIM is unchanged and so is the field's
    // behaviour; what moved is the file that hosts it, and a census that kept
    // reading the old one would report zero blurring handlers, i.e. pass its
    // sibling assertion vacuously while pinning nothing.
    const src = strip(
      readFileSync(path.join(REPO, "src/components/HexColorField.tsx"), "utf8"),
      true,
    );
    const blurring = keydownHandlers(src).filter((x) => ENDS_SESSION.test(x.body));
    expect(blurring.length).toBeGreaterThan(0);
    expect(blurring.every((x) => !hasDistinctCancel(x.body))).toBe(true);
  });

  it("a field that commits on EVERY keystroke has nothing left to cancel", () => {
    // SizeStepper / PanelTextSizeRow DO name Escape and DO blur — they are out
    // of the population only because their `onChange` already committed, so
    // Escape is deliberately synonymous with Enter and there is no promise to
    // break. Whether such a field should OFFER a cancel is a product question,
    // not this door's.
    for (const rel of Object.keys(PERMITTED_ESCAPE_ENTER_ALIASES)) {
      const src = strip(readFileSync(path.join(REPO, rel), "utf8"), true);
      const h = keydownHandlers(src);
      // They DO name Escape and they DO blur…
      expect(h.some((x) => NAMES_ESCAPE.test(x.body))).toBe(true);
      expect(h.some((x) => ENDS_SESSION.test(x.body))).toBe(true);
      // …but always in the same statement as Enter, which is the tell, and the
      // REASON is that `onChange` has already committed every keystroke.
      expect(h.every((x) => !hasDistinctCancel(x.body))).toBe(true);
      expect(/onChange=\{[\s\S]{0,400}?commit/.test(src)).toBe(true);
    }
  });
});

/* ── The UNMOUNT-ON-CANCEL family (task 555) ────────────────────────────────
 *
 * 529 recorded a ~10-site family one step away: fields whose Escape UNMOUNTS
 * the input instead of blurring. Removing a focused element dispatches no
 * `focusout` in current browsers, so none of them is live — each becomes a
 * member of the door's population the day someone adds a `.blur()`. 529
 * deliberately did not convert them (converting correct sites on a premise it
 * had not measured is the "broadest blast radius" error), and 555 keeps that
 * posture: `FigureAnnotation` was pulled in by its COMMIT, not its cancel.
 *
 * What was missing was any way to NOTICE the family moving. The two sets are
 * pinned as exact sets against ONE discovery, so a member that grows a `.blur()`
 * leaves this one and joins `cancellingFields()` — and both legs fail, which
 * turns a silent hazard into a decision someone has to make on purpose. */
function unmountingCancelFields(): string[] {
  const out: string[] = [];
  for (const { rel, src } of productionSources()) {
    if (!src.includes("Escape")) continue;
    for (const h of keydownHandlers(src)) {
      if (!hasDistinctCancel(h.body)) continue;
      if (ENDS_SESSION.test(h.body)) continue;
      out.push(rel);
      break;
    }
  }
  return [...new Set(out)].sort();
}

describe("CENSUS — the unmount-on-cancel family is unchanged", () => {
  it("is exactly the declared set, and none of them blurs", () => {
    // CitationCard LEFT (task 1094). It sat here only because the door regexes
    // were case-sensitive: its Code box cancels through `codeSession.cancel(`,
    // which `session\.` did not match, so a DOORED field read as one that never
    // ends its session. Both its keydowns take the door; the census now reads
    // any `…Session.cancel(` binding as the door.
    //
    // PreferencesModal JOINED (task 1094): its preset-name box's keydown is a
    // NAMED `handleKeyDown`, invisible until named handlers were resolved.
    // Escape unmounts the box (`setSaving(false)`) and its `onBlur` commits
    // nothing (it only closes an EMPTY box) — a member, not a convert.
    //
    // bib-review-request (task 981, declared by task 987): its compose note
    // has NO blur commit — Return mints the request and Escape drops the
    // draft, and BOTH endings unmount the input, so there is no second ending
    // for the door to suppress. A member, not a convert.
    //
    // `editor-layout/TabStrip.tsx` LEFT (task 1013): its doc-tab rename box is
    // now `InlineRenameInput`, which takes the door (census above).
    //
    // The gutter's reading lists JOINED (2026-11-08): Escape closes an open
    // row's card (`GutterList`) and the bibliography's search box
    // (`ReadingLists`) — both by unmounting, neither with a blur commit, and
    // the card yields to any field inside it that already handled the Escape.
    // BibEntryCard JOINED (task 1522): its "Edit entry" editor's container
    // keydown — Escape unmounts the editor (`cancelEditBib`), ⌘Enter commits
    // through the same Save as the button, and no field has a blur commit, so
    // there is no second ending for the door to suppress. A member.
    // The Example card's source line JOINED (task 1678): Escape unmounts its
    // citekey/locator editor, Return commits through the same Save as the
    // button, and neither field commits on blur. A member.
    expect(unmountingCancelFields()).toEqual([
      "library/components/BibCard.tsx",
      "src/components/BibEntryCard.tsx",
      "src/components/ManageStylesModal.tsx",
      "src/components/PreferencesModal.tsx",
      "src/components/bib-review-request.tsx",
      "src/components/editor-layout/tool-gutter/GutterList.tsx",
      "src/components/editor-layout/tool-gutter/ReadingLists.tsx",
      "src/panels/Bibliography/BibliographyPanel.tsx",
      "src/panels/Examples/ExampleSourceLine.tsx",
      "src/panels/Outline/OutlinePanel.tsx",
      "src/panels/_shared/PanelGoalStrip.tsx",
      "src/text-objects/floats/float-title-field.tsx",
    ]);
  });
});

/* ── The ALIAS census (task 555) ────────────────────────────────────────────
 *
 * `hasDistinctCancel` is the census's own escape hatch: a handler that says
 * `e.key === "Enter" || e.key === "Escape"` drops OUT of the population, and
 * 529 justified that with two members it named BY HAND. A hand list inside a
 * guard that exists to outlaw hand lists can only ever speak for the files
 * someone remembered — and the third aliasing field was CitationCard's Code
 * box, whose Escape ran `commitCodeDraft`. It held a draft AND debounced a
 * write behind it, so the alias was a lie in both directions: the key the user
 * presses to abandon an edit SAVED it, and no leg anywhere could see that,
 * because aliasing is exactly what removes a field from 529's population.
 *
 * So the aliases are DISCOVERED and pinned as an EXACT SET, each with the one
 * property that makes the alias honest: the field's `onChange` commits every
 * keystroke, so Escape has nothing left to cancel. A new field that aliases
 * fails here until someone states why — which is the question 555 had to be
 * asked by hand. */
const PERMITTED_ESCAPE_ENTER_ALIASES: Record<string, string> = {
  "src/components/SizeStepper.tsx":
    "onChange calls commitRaw on every keystroke — the value is already live, " +
    "so Escape has nothing to revert to.",
  "src/components/PanelTextSizeRow.tsx":
    "onChange calls commit(panelKey, n) on every keystroke — same reason.",
};

/** Every keydown that answers Escape and Enter in ONE statement. */
function aliasingFields(): string[] {
  const out: string[] = [];
  for (const { rel, src } of productionSources()) {
    if (!src.includes("Escape")) continue;
    for (const h of keydownHandlers(src)) {
      if (!NAMES_ESCAPE.test(h.body)) continue;
      if (hasDistinctCancel(h.body)) continue;
      out.push(rel);
      break;
    }
  }
  return [...new Set(out)].sort();
}

describe("CENSUS — Escape may alias Enter only where nothing can be cancelled", () => {
  it("the aliasing population is exactly the declared set", () => {
    // An EXACT set, not a floor: an unexplained alias must fail, and a
    // declared member that has since stopped aliasing must stop being excused.
    expect(aliasingFields()).toEqual(
      Object.keys(PERMITTED_ESCAPE_ENTER_ALIASES).sort(),
    );
  });

  it("the census can see an alias at all", () => {
    // Anchored on the two live members rather than on the drained defect: a
    // canary standing on the thing being fixed evaporates with the fix.
    expect(aliasingFields().length).toBeGreaterThan(0);
  });
});
