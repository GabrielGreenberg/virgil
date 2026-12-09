// @vitest-environment jsdom
/**
 * Task 548 — a NodeView owns its timers' lifetime.
 *
 * The v0.1.104 release gate FAILED with every test passing:
 *
 *     Tests  11240 passed | 19 skipped
 *     Errors  2 errors
 *     ReferenceError: document is not defined
 *       ❯ Timeout._onTimeout src/lib/editor-extensions.ts:1204:13
 *
 * The heading strip's label input armed a 30 ms refocus KEEPER, cleared by a
 * 250 ms wall-clock timeout and by nothing else. When the owning test file
 * finished inside that window, vitest tore jsdom down with the keeper's last
 * ticks still on Node's timer heap; the next tick read `document` and threw
 * into nobody's handler. Vitest exits 1 on an unhandled error whatever the
 * assertions said. Load-dependent (the file passes 7/7 alone; a re-run of the
 * identical commit went green), so it presents as "the deploy failed" over a
 * green summary — the most expensive shape a CI failure can have.
 *
 * The keeper is NOT the bug — it exists because something steals focus from a
 * freshly-mounted input in its first ~250 ms — and a `typeof document` guard
 * would silence the symptom while leaving the timer running against a dead
 * environment. The bug is a timer whose OUTER bound was a wall clock rather
 * than the view. So every vanilla NodeView now arms its timers through ONE
 * `ViewLifetime` (`view-lifetime.ts`) that `destroy()` disposes.
 *
 * ## What the legs measure
 *
 * Fake timers make the leak COUNTABLE: `vi.getTimerCount()` after
 * `editor.destroy()` is the number of timers that outlived their view. Every
 * leg reads that count as a DELTA against the editor's own baseline (TipTap
 * and the plugins arm timers of their own), and the CANARY leg proves opening
 * an input RAISES the count, so a zero delta can never mean "the probe is
 * blind". The keeper's REASON for existing is pinned too — it holds focus for
 * its window and then lets go — so a fix that quietly deleted it fails here.
 *
 * ## Why no pre-548 suite could see this
 *
 * Every suite that drives these inputs (`refocus-no-scroll`,
 * `label-rename-refs`, `heading-strip-keyboard`, `render-annot-bail`, the
 * expex fixtures) ends with `editor.destroy()` in a `finally` and asserts
 * nothing about what is still armed afterwards — the leaked ticks are
 * unrepresentable in all of them, because they fire after the test that
 * could have observed them has already passed.
 *
 * The leg with teeth is the CENSUS: the lifetime was never the part that
 * could misbehave, a NodeView that arms a bare `setTimeout` beside it is, and
 * that type-checks and runs perfectly. Population DISCOVERED (every shipped
 * file that spells `addNodeView(`), reach = the transitive closure over
 * same-file function declarations (a list NodeView's body lives in a factory
 * one call away), allowlist EMPTY.
 *
 * Task 1747 widened both axes. REACH: a same-file census never read the
 * helper modules the timer work moved into (`label-edit-session`,
 * `title-edit-session`, `inline-atom-grab`, `autoSizeInput`, …) — they
 * RECEIVE the lifetime but spell no NodeView. The second population is keyed
 * on the door instead: every shipped `.ts` module importing `view-lifetime`,
 * scanned whole. VERB: the old needle skipped every dotted call, so
 * `window.setTimeout(` / `globalThis.requestAnimationFrame(` walked past it,
 * and it never knew `queueMicrotask(` (a microtask outlives a view too).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { REPO_ROOT, codeOnly, trackedFiles } from "@/lib/__tests__/_source-scan";
import {
  braceBody,
  nodeViewRegions,
  nodeViewPopulation,
  lifetimeReceiverPopulation,
} from "./_nodeview-census";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/react";
import {
  buildEditorExtensions,
  type EditorExtensionsCtx,
} from "@/lib/editor-extensions";

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const FAKE: NonNullable<Parameters<typeof vi.useFakeTimers>[0]> = {
  toFake: [
    "setTimeout", "clearTimeout", "setInterval", "clearInterval",
    "requestAnimationFrame", "cancelAnimationFrame",
  ],
};

function ctx(): EditorExtensionsCtx {
  return {
    surface: "main",
    editableRef: { current: true },
    cardContext: false,
    callbacks: {},
    docIdRef: { current: null },
    anchoredUuidsRef: { current: new Set<string>() },
    host: null,
  };
}

const P = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

/** One of every NodeView that mounts an edit input. */
function fixture(): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1, uuid: "h-1", label: null },
        content: [{ type: "text", text: "Introduction" }],
      },
      { type: "paragraph", attrs: { uuid: "p-1" }, content: [{ type: "text", text: "A titled paragraph." }] },
      {
        type: "bulletList",
        attrs: { uuid: "l-1" },
        content: [{ type: "listItem", attrs: { uuid: "li-1" }, content: [P("item")] }],
      },
      {
        type: "exampleBlock",
        attrs: { uuid: "ex-1", kind: "multi" },
        content: [
          {
            type: "exampleItemList",
            content: [
              { type: "exampleItem", attrs: { uuid: "exi-1" }, content: [P("gloss")] },
            ],
          },
        ],
      },
      P("Tail paragraph."),
    ],
  };
}

let live: { editor: Editor; el: HTMLElement } | null = null;

function mount() {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const editor = new Editor({
    element: el,
    extensions: buildEditorExtensions(ctx()),
    content: fixture(),
  });
  live = { editor, el };
  return { editor, el };
}

afterEach(() => {
  if (live) {
    if (!live.editor.isDestroyed) live.editor.destroy();
    live.el.remove();
    live = null;
  }
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const click = (el: Element) =>
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

/** Every edit surface the fixture mounts, keyed by the NodeView it belongs to. */
const SURFACES: Record<string, { open: (root: HTMLElement) => HTMLInputElement }> = {
  "heading (label)": {
    open(root) {
      click(root.querySelector('[data-uuid="h-1"] .heading-annotation .heading-label-add')!);
      return root.querySelector<HTMLInputElement>('[data-uuid="h-1"] input.heading-label-input')!;
    },
  },
  "paragraph (title)": {
    open(root) {
      click(root.querySelector('[data-uuid="p-1"] .par-title-annotation')!);
      // The paragraph's input is body-appended (it positions over the strip).
      return document.body.querySelector<HTMLInputElement>(":scope > input.par-title-input")!;
    },
  },
  "list (title)": {
    open(root) {
      click(root.querySelector('[data-uuid="l-1"] .par-title-annotation')!);
      return document.body.querySelector<HTMLInputElement>(":scope > input.par-title-input")!;
    },
  },
  "exampleBlock (title)": {
    open(root) {
      click(root.querySelector('[data-uuid="ex-1"] .par-title-annotation')!);
      return root.querySelector<HTMLInputElement>('[data-uuid="ex-1"] .par-title-annotation input')!;
    },
  },
  "exampleBlock (label)": {
    open(root) {
      click(root.querySelector('[data-uuid="ex-1"] .expex-label-annotation .heading-label-add')!);
      return root.querySelector<HTMLInputElement>('[data-uuid="ex-1"] .expex-label-annotation input')!;
    },
  },
  "exampleItem (label)": {
    open(root) {
      click(root.querySelector('[data-uuid="exi-1"] .expex-item-label-annotation .heading-label-add')!);
      return root.querySelector<HTMLInputElement>('[data-uuid="exi-1"] .expex-item-label-annotation input')!;
    },
  },
};

// ---------------------------------------------------------------------------
// Behavioural legs
// ---------------------------------------------------------------------------

describe("task 548 — no timer outlives the NodeView that armed it", () => {
  for (const [name, surface] of Object.entries(SURFACES)) {
    it(`${name}: opening the input ARMS timers (canary — the probe can see them)`, () => {
      vi.useFakeTimers(FAKE);
      const { el } = mount();
      const baseline = vi.getTimerCount();
      const input = surface.open(el);
      expect(input).not.toBeNull();
      expect(vi.getTimerCount()).toBeGreaterThan(baseline);
    });

    it(`${name}: destroying the editor INSIDE the window takes every timer with it — none fires afterwards`, () => {
      vi.useFakeTimers(FAKE);
      const { editor, el } = mount();
      const baseline = vi.getTimerCount();
      const input = surface.open(el);
      const focus = vi.spyOn(input, "focus");
      // Inside every window the inputs arm: the focus frame (16 ms), the
      // keeper (30 ms), the blur guard (150–200 ms), the keeper expiry (250).
      vi.advanceTimersByTime(5);
      editor.destroy();
      // The delta is the count of timers that outlived their view.
      expect(vi.getTimerCount() - baseline).toBeLessThanOrEqual(0);
      // …and the clock running on says nothing reaches the dead view.
      focus.mockClear();
      expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
      expect(focus).not.toHaveBeenCalled();
    });
  }

  it("heading: a session ended by ESCAPE takes the keeper with it — no timers linger for the wall clock", () => {
    vi.useFakeTimers(FAKE);
    const { el } = mount();
    const baseline = vi.getTimerCount();
    const input = SURFACES["heading (label)"].open(el);
    vi.advanceTimersByTime(20); // the focus frame has fired; keeper + expiry + blur guard remain
    expect(vi.getTimerCount()).toBeGreaterThan(baseline);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    // The blur guard's 200 ms timeout is the ONE timer legitimately left (it
    // only flips a flag) — the keeper and its expiry are gone at once.
    expect(vi.getTimerCount() - baseline).toBeLessThanOrEqual(1);
    vi.advanceTimersByTime(300);
    expect(vi.getTimerCount() - baseline).toBeLessThanOrEqual(0);
  });

  it("body-appended inputs (paragraph / list title) leave the body when their view is destroyed mid-edit", () => {
    vi.useFakeTimers(FAKE);
    const { editor, el } = mount();
    SURFACES["paragraph (title)"].open(el);
    expect(document.body.querySelector(":scope > input.par-title-input")).not.toBeNull();
    editor.destroy();
    expect(document.body.querySelector(":scope > input.par-title-input")).toBeNull();

    const second = mount();
    SURFACES["list (title)"].open(second.el);
    expect(document.body.querySelector(":scope > input.par-title-input")).not.toBeNull();
    expect(document.body.querySelector(":scope > .par-title-edit-overlay")).not.toBeNull();
    second.editor.destroy();
    expect(document.body.querySelector(":scope > input.par-title-input")).toBeNull();
    expect(document.body.querySelector(":scope > .par-title-edit-overlay")).toBeNull();
  });
});

describe("task 548 — the keeper still does the job it exists for", () => {
  it("heading: the label input takes focus BACK for its first 250 ms, then lets go", () => {
    vi.useFakeTimers(FAKE);
    const { el } = mount();
    const thief = document.createElement("button");
    document.body.appendChild(thief);
    const input = SURFACES["heading (label)"].open(el);
    vi.advanceTimersByTime(16); // the focus frame
    expect(document.activeElement).toBe(input);

    // Inside the window: a steal is undone on the next keeper tick.
    thief.focus();
    expect(document.activeElement).toBe(thief);
    vi.advanceTimersByTime(30);
    expect(document.activeElement).toBe(input);

    // Past the window: the keeper has expired and a steal stands.
    vi.advanceTimersByTime(300);
    thief.focus();
    vi.advanceTimersByTime(60);
    expect(document.activeElement).toBe(thief);
  });
});

// ---------------------------------------------------------------------------
// The census
// ---------------------------------------------------------------------------

/** A NodeView region that arms a bare platform timer. EMPTY by design. */
const PERMITTED_BARE_NODEVIEW_TIMERS: Record<string, string> = {};

/**
 * How many NodeView bodies per file OWN a lifetime (spell `createViewLifetime(`).
 * An exact-set pin: a new NodeView that arms a timer must register here, and
 * a retired one must be retired here.
 */
const LIFETIME_OWNERS: Record<string, number> = {
  // paragraph title, heading label, and the list-title factory counted ONCE
  // PER REGION that reaches it — bulletList and orderedList each own one.
  "src/lib/editor-extensions.ts": 4,
  "src/lib/tiptap/expex.ts": 2, // exampleBlock (title + label), exampleItem (label)
};

/**
 * A platform timer armed OUTSIDE a lifetime: the bare verb, the same verb
 * reached through a global object (`window.` / `globalThis.` / `self.`), and
 * `queueMicrotask(`. `lifetime.setTimeout(` (any other receiver) is the door
 * and stays out. Group 1 names the verb.
 */
const BARE_TIMER =
  /(?:(?:^|[^.\w$])|\b(?:window|globalThis|self)\.)(setTimeout|setInterval|requestAnimationFrame|queueMicrotask)\s*\(/g;
const verbOf = (m: RegExpMatchArray) => m[1];

/**
 * A lifetime-receiving module's timer armed outside the lifetime, by
 * `file: verb` → reason. Each row must still hit (stale leg below).
 */
const PERMITTED_RECEIVER_TIMERS: Record<string, string> = {
  "src/lib/autoSizeInput.ts: requestAnimationFrame":
    "the no-lifetime fallback for React callers (`lifetime` is optional); a React field's effect " +
    "cleanup cancels it — every NodeView call site passes its lifetime (the arity leg below)",
};


describe("task 548 — census: a NodeView arms every timer through its lifetime", () => {
  const files = nodeViewPopulation();
  // Not point-free: `flatMap` would pass the INDEX as the reading (task 552).
  const regions = files.flatMap((f) => nodeViewRegions(f));

  it("the population is discovered and non-empty (both offenders are in it)", () => {
    expect(files).toContain("src/lib/editor-extensions.ts");
    expect(files).toContain("src/lib/tiptap/expex.ts");
    expect(regions.length).toBeGreaterThan(5);
  });

  it("can see a bare timer (synthetic canary)", () => {
    const planted = "addNodeView() { return () => { setTimeout(() => {}, 30); return { dom }; }; }";
    expect(Array.from(codeOnly(planted).matchAll(BARE_TIMER))).toHaveLength(1);
    const doored = "addNodeView() { return () => { lifetime.setTimeout(() => {}, 30); return { dom }; }; }";
    expect(Array.from(codeOnly(doored).matchAll(BARE_TIMER))).toHaveLength(0);
  });

  it("can see a global-prefixed timer and a microtask (task 1747 plants)", () => {
    for (const planted of [
      "window.setTimeout(() => {}, 30);",
      "globalThis.requestAnimationFrame(() => {});",
      "self.setInterval(() => {}, 30);",
      "queueMicrotask(() => {});",
      "x = 1; queueMicrotask(cb)",
    ]) {
      const hits = Array.from(codeOnly(planted).matchAll(BARE_TIMER));
      expect(hits, planted).toHaveLength(1);
    }
    for (const doored of [
      "lifetime.setTimeout(() => {}, 30);",
      "this.lifetime.requestAnimationFrame(cb);",
      "scope.queueMicrotask(cb);",
      "mysetTimeout(cb);",
    ]) {
      expect(Array.from(codeOnly(doored).matchAll(BARE_TIMER)), doored).toHaveLength(0);
    }
  });

  it("no NodeView body — or helper it reaches — spells a bare setTimeout / setInterval / requestAnimationFrame", () => {
    const hits: string[] = [];
    for (const r of regions) {
      for (const m of r.text.matchAll(BARE_TIMER)) {
        if (PERMITTED_BARE_NODEVIEW_TIMERS[r.label]) continue;
        hits.push(`${r.label}: ${verbOf(m)}(`);
      }
    }
    expect(hits, "a NodeView timer outside its ViewLifetime — arm it through `lifetime.*` (task 548)").toEqual([]);
  });

  it("the lifetime-receiving modules are discovered by the door (task 1747)", () => {
    const receivers = lifetimeReceiverPopulation();
    for (const f of [
      "src/lib/tiptap/label-edit-session.ts",
      "src/lib/tiptap/title-edit-session.ts",
      "src/lib/tiptap/inline-atom-grab.ts",
      "src/lib/autoSizeInput.ts",
      "src/lib/editor-extensions.ts",
    ]) {
      expect(receivers).toContain(f);
    }
    expect(receivers).not.toContain("src/lib/tiptap/view-lifetime.ts");
    expect(receivers.some((f) => f.endsWith(".tsx") || f.startsWith("src/hooks/"))).toBe(false);
  });

  it("no module that RECEIVES a lifetime arms a timer outside it (task 1747)", () => {
    const hits: string[] = [];
    const seen = new Set<string>();
    for (const f of lifetimeReceiverPopulation()) {
      const src = codeOnly(fs.readFileSync(path.join(REPO_ROOT, f), "utf8"));
      for (const m of src.matchAll(BARE_TIMER)) {
        const key = `${f}: ${verbOf(m)}`;
        if (PERMITTED_RECEIVER_TIMERS[key]) {
          seen.add(key);
          continue;
        }
        const line = src.slice(0, m.index!).split("\n").length;
        hits.push(`${f}:${line}: ${verbOf(m)}(`);
      }
    }
    expect(hits, "a timer armed beside the lifetime this module receives — arm it through `lifetime.*` (task 1747)").toEqual([]);
    const stale = Object.keys(PERMITTED_RECEIVER_TIMERS).filter((k) => !seen.has(k));
    expect(stale, "a PERMITTED_RECEIVER_TIMERS row no longer hits — delete it").toEqual([]);
  });

  it("a bare timer planted in a lifetime-receiving helper turns the receiver leg red (plant)", () => {
    const f = "src/lib/tiptap/label-edit-session.ts";
    const src = codeOnly(fs.readFileSync(path.join(REPO_ROOT, f), "utf8"));
    expect(Array.from(src.matchAll(BARE_TIMER))).toHaveLength(0);
    const planted = codeOnly(fs.readFileSync(path.join(REPO_ROOT, f), "utf8") + "\nsetTimeout(() => {}, 30);\n");
    expect(Array.from(planted.matchAll(BARE_TIMER))).toHaveLength(1);
  });

  it("every NodeView that owns a lifetime disposes it from destroy() — and the owners are an exact set", () => {
    const owners: Record<string, number> = {};
    const undisposed: string[] = [];
    for (const r of regions) {
      const owns = (r.text.match(/\bcreateViewLifetime\s*\(/g) ?? []).length;
      if (!owns) continue;
      owners[r.file] = (owners[r.file] ?? 0) + owns;
      // Each returned NodeView spec must spell `destroy() { … .dispose() … }`.
      const destroys = Array.from(r.text.matchAll(/\bdestroy\s*\(\s*\)\s*\{/g));
      const disposing = destroys.filter((m) => {
        const [a, b] = braceBody(r.text, m.index! + m[0].length - 1);
        return /\.dispose\s*\(\s*\)/.test(r.text.slice(a, b + 1));
      });
      if (disposing.length < owns) undisposed.push(`${r.label}: ${owns} lifetime(s), ${disposing.length} disposing destroy()`);
    }
    expect(undisposed).toEqual([]);
    expect(owners).toEqual(LIFETIME_OWNERS);
  });

  it("an autoSizeInput mounted by a NodeView hands the lifetime in (its first measure is a frame)", () => {
    const bare: string[] = [];
    for (const r of regions) {
      for (const m of r.text.matchAll(/\bautoSizeInput\s*\(([^()]*)\)/g)) {
        const args = m[1].split(",").map((s) => s.trim()).filter(Boolean);
        if (args.length < 3) bare.push(`${r.label}: autoSizeInput(${m[1].trim()})`);
      }
    }
    expect(bare).toEqual([]);
  });

  it("the React twin (FigureAnnotation) arms no timer at all — its focus is a synchronous effect", () => {
    const src = codeOnly(fs.readFileSync(path.join(REPO_ROOT, "src/components/FigureAnnotation.tsx"), "utf8"));
    expect(Array.from(src.matchAll(BARE_TIMER))).toEqual([]);
  });

  it("every React NodeView component that arms a timer also cancels one (a stated, weaker check)", () => {
    // Population: the component files `ReactNodeViewRenderer(<Name>)` mounts.
    const names = new Set<string>();
    for (const f of files) {
      const src = codeOnly(fs.readFileSync(path.join(REPO_ROOT, f), "utf8"));
      for (const m of src.matchAll(/\bReactNodeViewRenderer\s*\(\s*(\w+)/g)) names.add(m[1]);
    }
    expect(names.size).toBeGreaterThan(0);
    const components = trackedFiles("src", /\.tsx$/)
      .filter((p) => !p.includes("__tests__") && names.has(path.basename(p, ".tsx")));
    expect(components.length).toBeGreaterThan(0);
    const unbounded: string[] = [];
    for (const p of components) {
      const src = codeOnly(fs.readFileSync(p, "utf8"));
      const arms = Array.from(src.matchAll(BARE_TIMER)).length;
      if (!arms) continue;
      if (!/\b(clearTimeout|clearInterval|cancelAnimationFrame)\s*\(/.test(src)) {
        unbounded.push(path.relative(REPO_ROOT, p));
      }
    }
    expect(unbounded).toEqual([]);
  });
});
