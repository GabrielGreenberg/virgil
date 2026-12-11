// Task 598 — the leg with TEETH for "a window listener registered per pane".
//
// N `EditorPane`s are alive at once (multi-doc keep-alive + the Library
// Reader), so an app-global `window` / `document` listener in the pane's
// subtree is answered by every pane. The per-doc-services law stated the rule
// for ONE handler (`virgil-stack-drop`); a sweep found the rest of the family
// ungated — a click in paper A discarding a blank card in paper B, and orphan
// events clearing cards in a document nobody touched.
//
// The census walks the static + dynamic import closure of `EditorPane.tsx` and
// requires EVERY `window.addEventListener("…")` / `document.addEventListener("…")`
// in it to be declared in LEDGER with a scope, exactly (events are a multiset
// per file: a new registration fails, a removed one fails as stale). A scope
// is not just a label — each carries a source check the file must pass.
//
// The preferred door for a new per-pane listener is `usePaneScopedListener`
// (visibility-context.tsx), which registers with a non-literal event type and
// therefore needs no ledger row at its call sites. The orphan events have their
// own door (`orphan-events.ts`), censused at the bottom.
//
// STATED LIMITS: the needle sees a literal `window` / `document` receiver and a
// literal event name. An aliased receiver, a `globalThis.` receiver, or an
// event name held in a variable passes unseen outside the two doors (the last
// is refused below). The closure is IMPORT reachability, which over-approximates
// "mounted per pane" — module singletons appear and are declared as such.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { commentsStripped, trackedFiles } from "@/lib/__tests__/_source-scan";
import { SRC, paneImportClosure, relToSrc } from "./_pane-closure";

type Scope =
  /** Answers only while its pane is shown (`usePaneScopedListener`, or a
   *  handler reading the visibility ref / the geometry service's flag). */
  | "visible"
  /** Gated on the event's `docId`. */
  | "doc"
  /** Gated on the event naming THIS pane (`PaneRootContext` id) as its
   *  producer's owner — stricter than visibility, which two Library Readers
   *  on screen at once both pass (task 1453). */
  | "owner"
  /** Bails unless the event target is inside this pane's own DOM. */
  | "target"
  /** Armed on a gesture's start and removed on its end, inside the pane the
   *  gesture started in. */
  | "gesture"
  /** Registered only while a popup/menu/dialog this pane opened is open; acts
   *  on that popup's local state only. */
  | "open-state"
  /** Every pane MUST answer — each flushes / releases its own document. */
  | "by-design"
  /** Every subscriber mirrors ONE app-wide value, so every pane answering is
   *  correct (a shared pref, a cross-window storage key). */
  | "shared-state"
  /** A module-level install-once (or per-doc service) — not per pane. */
  | "singleton";

interface Row {
  scope: Scope;
  /** `target.event`, one entry per registration. A file whose listeners have
   *  different scopes takes one row per scope, keyed `file#scope`. */
  events: string[];
  why: string;
}

/** What each scope requires of the file's code (comments stripped). */
const SCOPE_TEETH: Record<Scope, RegExp> = {
  visible: /\b(?:useIsVisibleRef|usePaneScopedListener|isVisibleRef|visibleRef)\b|\bif\s*\(\s*!visible\b/,
  doc: /\bdocId\s*!==|!==\s*docId\b|\bdocId\b\s*\)\s*return/,
  owner: /\.ownerPane\s*!==\s*paneRootId\b/,
  target: /\.contains\(/,
  gesture: /removeEventListener\(/,
  "open-state": /removeEventListener\(/,
  "by-design": /removeEventListener\(/,
  "shared-state": /removeEventListener\(/,
  singleton:
    /\b(?:installed|attached|\w+Installed|intervalId|cleanups|detach\w*)\b|^if \(typeof window !== "undefined"\) \{\n\s+window\.addEventListener/m,
};

const LEDGER: Record<string, Row> = {
  "lib/card-body-room.ts": {
    scope: "singleton",
    events: ["window.resize"],
    why: "ONE listener shared by every expanded card body (task 1683), armed while any is mounted and detached with the last; parked through parkDuringLayoutGesture; a hidden pane's bodies have no layout and are skipped by the measure itself",
  },
  "components/EditorPane.tsx": {
    scope: "owner",
    events: ["window.virgil-stack-drop"],
    why: "the float→Stack drop names the pane that mounts the float; only that pane captures it (visibility alone let two visible Readers both answer — task 1453)",
  },
  "components/FloatingPanel.tsx": {
    scope: "gesture",
    events: ["window.mousemove", "window.mouseup", "window.keydown"],
    why: "float drag, armed on the header mousedown; the keydown answers only a LIVE gesture's Escape (claimed cancel, task 1617)",
  },
  "components/PendingChangePill.tsx": {
    scope: "visible",
    events: ["window.resize"],
    why: "placement re-solve; skipped in a hidden pane, re-poked on show",
  },
  "components/SelectionActionsMenu.tsx": {
    scope: "visible",
    events: ["window.mousedown", "window.resize", "window.keydown", "document.focusin"],
    why: "resize gated on visibility; mousedown bails unless inside this editor (its end edge is watchHeldPress, armed only by that press — task 993); keydown bails unless this editor is focused; focusin is armed only while this pane's menu is OPEN, and a hidden pane closes its menu (task 753) — it re-asks the caret-mode focus gate when focus moves between the menu family and the page (task 1548)",
  },
  "components/drop-mode/controller.ts": {
    scope: "gesture",
    events: ["window.mousemove", "window.mouseup", "window.keydown", "window.mouseup"],
    why: "drop-mode session listeners, torn down when the session ends; the second mouseup is armReleaseCommit's one-shot (task 772), disarmed by firing or by the session's end",
  },
  "components/drop-mode/pending-session.ts": {
    scope: "gesture",
    events: ["window.mousemove", "window.keydown"],
    why: "the pending drop press (task 1192): armed on a producer's mousedown, removed on the drag threshold or the held press's end (watchHeldPress)",
  },
  "components/editor-layout/editor-scrollbar.tsx": {
    scope: "visible",
    events: ["window.resize", "window.mousemove", "window.mouseup"],
    why: "resize re-measure gated on visibility; the pair is the thumb drag gesture",
  },
  "components/editor-layout/event-bridges/footnote-sync.ts": {
    scope: "doc",
    events: [
      "window.virgil-footnote-orphaned",
      "window.virgil-footnote-suppress-orphan",
      "window.virgil-footnote-panel-dropped",
      "window.virgil-footnote-consumed-archive",
      "window.FOOTNOTE_LIVE_EVENT",
    ],
    why: "each footnote event carries the originating docId (FOOTNOTE_LIVE_EVENT: the detector's liveness sweep that clears orphan records whose footnote is live again, task 1675)",
  },
  "components/menu/useMenuDismiss.ts": {
    scope: "open-state",
    events: ["window.keydown"],
    why: "Escape for an open menu (its click-away rides the outside-press door, lib/outside-press.ts, task 1705)",
  },
  "lib/outside-press.ts": {
    scope: "open-state",
    events: ["window.pointerdown", "window.mousedown"],
    why: "the ONE outside-press door (task 1705): armed only while a menu / popover / scrimless dialog is open; its disposer removes both",
  },
  "components/menu/useMenuKeyboard.ts": {
    scope: "open-state",
    events: ["window.keydown"],
    why: "arrow-key navigation for an open menu",
  },
  "lib/key-intent.ts": {
    scope: "gesture",
    events: ["window.keydown", "window.keyup", "window.blur"],
    why: "swallows the auto-repeat of the ONE held key that just activated a menu row, until its keyup (task 994)",
  },
  "components/panel-primitives.tsx": {
    scope: "gesture",
    events: ["window.mousemove", "window.mouseup"],
    why: "a card drag pair (the keyboard-nav hover quiet is LIST-scoped since task 1618, not a document listener)",
  },
  "components/dialog-contract.ts": {
    scope: "open-state",
    events: ["window.keydown"],
    why: "Escape for an open non-SystemDialog dialog (the Fonts… tool window, task 1304), gated on the dialog stack's key owner",
  },
  "components/system-dialog.tsx": {
    scope: "open-state",
    events: ["document.keydown", "window.keydown"],
    why: "key trap for an open dialog (its outside-click rides the outside-press door, task 1705)",
  },
  "hooks/useCollab.ts": {
    scope: "by-design",
    events: ["window.pagehide", "window.pageshow"],
    why: "each pane releases its own pen + presence on pagehide and re-joins presence on bfcache restore (task 872)",
  },
  "hooks/useDocument.ts#doc": {
    scope: "doc",
    events: ["window.TEX_DELIMITERS_CHANGED_EVENT"],
    why: "the delimiters event carries its docId",
  },
  "hooks/useDocument.ts": {
    scope: "by-design",
    events: ["window.pagehide", "window.beforeunload"],
    why: "each pane flushes its own document on unload",
  },
  "hooks/useAiRequests.ts": {
    scope: "doc",
    events: ["window.SIDECAR_CHANGED_EVENT"],
    why: "sidecar-changed carries its docId",
  },
  "hooks/useCitations.ts": {
    scope: "doc",
    events: ["window.DOC_BIB_CHANGED_EVENT"],
    why: "bib-changed carries its docId",
  },
  "hooks/useLatexSource.ts": {
    scope: "doc",
    events: ["window.TEX_DELIMITERS_CHANGED_EVENT"],
    why: "the delimiters event carries its docId",
  },
  "hooks/useSidecarReread.ts": {
    scope: "doc",
    events: ["window.SIDECAR_CHANGED_EVENT"],
    why: "sidecar-changed carries its docId + filename (the one external re-read every sidecar hook shares, task 1078)",
  },
  "lib/figures/doc-graphics-path.ts": {
    scope: "singleton",
    events: ["window.TEX_DELIMITERS_CHANGED_EVENT"],
    why: "per-doc \\graphicspath registry installs ONE listener; the event's docId picks the entry (task 1437)",
  },
  "lib/doc-products/pipeline.ts": {
    scope: "doc",
    events: ["window.TEX_DELIMITERS_CHANGED_EVENT"],
    why: "the delimiters event carries its docId",
  },
  "hooks/useDragPosition.ts": {
    scope: "gesture",
    events: ["window.mousemove", "window.mouseup"],
    why: "drag pair",
  },
  "hooks/useEmergencyMirror.ts": {
    scope: "by-design",
    events: ["window.pagehide", "window.beforeunload"],
    why: "each pane mirrors its own unsaved document on unload",
  },
  "hooks/useFloatingMenuPosition.ts": {
    scope: "open-state",
    events: ["window.resize", "window.scroll"],
    why: "re-anchors a menu only while it is mounted/open",
  },
  "hooks/useInTextPositions.ts": {
    scope: "visible",
    events: ["window.resize"],
    why: "the deck's schedule early-outs on isVisibleRef",
  },
  "hooks/useMarginEdit.ts": {
    scope: "gesture",
    events: ["window.mousemove", "window.mouseup", "window.blur"],
    why: "margin drag gesture (its Escape goes through usePaneScopedListener)",
  },
  "hooks/useWindowChrome.ts": {
    scope: "singleton",
    events: ["window.resize"],
    why: "one app-wide window-chrome store",
  },
  "lib/cross-window-storage.ts": {
    scope: "shared-state",
    events: ["window.SAME_WINDOW_EVENT", "window.pagehide", "window.storage"],
    why:
      "one shared storage-event fan-out (native `storage` from peer windows + its in-window twin `SAME_WINDOW_EVENT`, task 1014 — each subscription holds one of each and removes both); plus `useMirroredDraft`'s pagehide flush — one per mirrored buffer (two today), and the edge exists precisely so a teardown SETTLES the debounced write instead of cancelling it (task 629)",
  },
  "lib/disk-watcher.ts": {
    scope: "singleton",
    events: ["document.visibilitychange", "window.focus"],
    why: "per-doc watcher service; each polls its own file on return",
  },
  "lib/drag-ghost.ts": {
    scope: "gesture",
    events: ["document.dragover", "document.dragend", "document.drop", "document.visibilitychange"],
    why: "HTML5 drag ghost, torn down when the drag ends",
  },
  "lib/editor-geometry/service.ts": {
    scope: "visible",
    events: ["window.resize"],
    why: "per-editor service; its passes bail while the service is not visible",
  },
  "lib/figures/pick-file.ts": {
    scope: "gesture",
    events: ["window.focus"],
    why: "one-shot file-dialog close detection",
  },
  "lib/input-modality.ts": {
    scope: "singleton",
    events: ["document.keydown"],
    why: "one app-wide modality tracker",
  },
  "lib/keystroke-latency-probe.ts": {
    scope: "singleton",
    events: ["window.keydown"],
    why: "dev/test probe, installed once",
  },
  "lib/pane-resize/layout-gesture-bus.ts": {
    scope: "singleton",
    events: ["window.resize"],
    why: "one app-wide gesture publisher",
  },
  "lib/pane-resize/pointer-invariants.ts": {
    scope: "gesture",
    events: ["window.mouseup", "window.mousemove", "window.contextmenu", "window.blur", "window.keydown"],
    why: "watchHeldPress: a press latch's end edge, armed at the press in the pane it started in and removed on the first end event (task 993); armGestureEscape: a drag's claimed Escape, armed on its threshold and disarmed by its one teardown (task 1617)",
  },
  "lib/pane-resize/use-pane-resize-handle.ts": {
    scope: "gesture",
    events: ["window.keydown", "document.lostpointercapture", "window.pointerup", "window.pointercancel"],
    why: "the pane-resize engine's gesture listeners",
  },
  "lib/print.ts": {
    scope: "singleton",
    events: ["window.afterprint", "window.beforeprint"],
    why: "module-level browser-menu print hook + the ONE print-posture door's one-shot afterprint, shared by both print doors (task 608); the door resolves the VISIBLE pane itself (task 597)",
  },
  "lib/scroll-reposition-probe.ts": {
    scope: "singleton",
    events: ["window.scroll"],
    why: "dev/test probe, installed once",
  },
  "lib/sidecar-watcher.ts": {
    scope: "singleton",
    events: ["document.visibilitychange", "window.focus"],
    why: "per-doc watcher service; each polls its own sidecars on return",
  },
  "lib/spell/spell-client.ts": {
    scope: "singleton",
    events: ["window.online"],
    why: "one spell engine client",
  },
  "lib/tab-hidden.ts": {
    scope: "singleton",
    events: ["document.visibilitychange", "window.focus"],
    why: "one app-wide tab-return fan-out",
  },
  "lib/tiptap/inline-atom-grab.ts": {
    scope: "gesture",
    events: [
      "window.click",
      "window.mousedown",
      "window.mousemove",
      "window.mousemove",
      "window.mouseup",
      "window.mouseup",
    ],
    why: "atom drag pair + its one-shot click swallow, clocked from the release (mouseup / button-up move) and retired by a fresh press",
  },
  "panels/Outline/focus-band-drag.ts": {
    scope: "gesture",
    events: ["document.mousemove", "document.mouseup", "window.keydown"],
    why: "focus-band drag pair + its Escape cancel (task 1167), which claims a press only while a drag is live — a hidden pane has none",
  },
  "text-objects/LiftHost.tsx": {
    scope: "gesture",
    events: ["window.mousemove", "window.mouseup"],
    why: "lift drag pair",
  },
  "text-objects/TextObjectGrabHandle.tsx": {
    scope: "visible",
    events: [
      "window.mousemove",
      "window.mouseup",
      "window.keydown",
      "document.mousemove",
      "window.scroll",
      "window.resize",
      "window.blur",
      "document.selectionchange",
    ],
    why: "hover/scroll/resize gated on visibility; blur (with the root element's mouseleave, unseen by this needle) is the pointer-exit release of the hover memory, also visibility-gated (task 1773); the pair is the grab drag, and the capture keydown is that press's Escape cancel (task 1444) — all three armed only by a press on THIS pane's handle; selectionchange bails unless the range is inside this editor",
  },
};

// ── the closure ──────────────────────────────────────────────────────────────

const rel = relToSrc;
const CODE = paneImportClosure();

const fileOf = (key: string) => key.split("#")[0];
/** The ledger's events per FILE, all of its rows merged. */
function ledgerEvents(r: string): string[] | null {
  const keys = Object.keys(LEDGER).filter((k) => fileOf(k) === r);
  if (keys.length === 0) return null;
  return keys.flatMap((k) => LEDGER[k].events).sort();
}

/** A literal event name, or a SCREAMING_CASE constant naming one. */
const LITERAL_RE =
  /\b(window|document)\s*\.\s*addEventListener\s*\(\s*(?:["'`]([\w-]+)["'`]|([A-Z][A-Z0-9_]*)\b)/g;
/** Anything else — an event type in a lower-case variable — is a door's. */
const DYNAMIC_TYPE_RE =
  /\b(?:window|document)\s*\.\s*addEventListener\s*\(\s*(?!["'`]|[A-Z][A-Z0-9_]*\b)/;

const DOORS = new Set(["lib/keep-alive/visibility-context.tsx", "lib/tiptap/orphan-events.ts"]);

function hitsOf(code: string): string[] {
  return [...code.matchAll(LITERAL_RE)].map((m) => `${m[1]}.${m[2] ?? m[3]}`).sort();
}

/** Multiset difference `a − b` (each element of `b` cancels one of `a`). */
function minus(a: string[], b: string[]): string[] {
  const left = [...b];
  return a.filter((x) => {
    const i = left.indexOf(x);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

/** A MISMATCH line that names its own fix (task 835): a listener moved onto a
 *  shared door leaves the ledger over-declared, and the worker hitting it in a
 *  targeted run should be told exactly which events to delete or add. */
function mismatchLine(r: string, want: string[], hits: string[]): string {
  const over = minus(want, hits);
  const under = minus(hits, want);
  const fix = [
    over.length ? `delete ${over.join(", ")} from its LEDGER entry (no longer registered in code)` : "",
    under.length ? `declare ${under.join(", ")} in its LEDGER entry (or route through usePaneScopedListener)` : "",
  ]
    .filter(Boolean)
    .join("; ");
  return `MISMATCH ${r}: ledger ${want.join(", ")} ≠ code ${hits.join(", ")} — ${fix}; update the entry's \`why\` to match`;
}

describe("per-pane listener census (task 598)", () => {
  it("the closure is real (canary: it reaches the pane's hooks)", () => {
    const files = [...CODE.keys()].map(rel);
    expect(files).toContain("hooks/usePristineCardManager.ts");
    expect(files).toContain("hooks/useNotes.ts");
    expect(CODE.size).toBeGreaterThan(200);
  });

  it("every window/document listener in the pane's closure is declared, exactly", () => {
    const drift: string[] = [];
    for (const [file, code] of CODE) {
      const r = rel(file);
      const hits = hitsOf(code);
      const declared = ledgerEvents(r);
      if (hits.length === 0) continue;
      if (!declared) {
        drift.push(`UNDECLARED ${r}: ${hits.join(", ")} — route it through usePaneScopedListener, or add a LEDGER row with a scope`);
        continue;
      }
      const want = declared;
      if (JSON.stringify(want) !== JSON.stringify(hits)) {
        drift.push(mismatchLine(r, want, hits));
      }
    }
    expect(drift.join("\n")).toBe("");
  });

  it("no ledger row is stale", () => {
    const stale = Object.keys(LEDGER).filter((k) => {
      const code = CODE.get(path.join(SRC, fileOf(k)));
      return !code || hitsOf(code).length === 0;
    });
    expect(stale).toEqual([]);
  });

  it("each declared scope is backed by the file's code", () => {
    const unbacked = Object.entries(LEDGER)
      .filter(([k, row]) => {
        const code = CODE.get(path.join(SRC, fileOf(k)));
        return code !== undefined && !SCOPE_TEETH[row.scope].test(code);
      })
      .map(([r, row]) => `${r} (${row.scope})`);
    expect(unbacked.join("\n")).toBe("");
  });

  it("a MISMATCH names its fix: the over- and under-declared events (task 835)", () => {
    const line = mismatchLine(
      "components/X.tsx",
      ["document.keydown", "document.mousedown", "window.mousemove"].sort(),
      ["window.mousemove", "window.resize"],
    );
    expect(line).toContain("delete document.keydown, document.mousedown from its LEDGER entry");
    expect(line).toContain("declare window.resize in its LEDGER entry");
    expect(mismatchLine("a", ["w.x", "w.x"], ["w.x"])).toContain("delete w.x from");
  });

  it("the teeth bite: a scope check fails on code that lacks its mechanism", () => {
    expect(SCOPE_TEETH.visible.test(`window.addEventListener("resize", f)`)).toBe(false);
    expect(SCOPE_TEETH.doc.test(`const { anchorId } = e.detail;`)).toBe(false);
  });

  it("a non-literal event type is registered only inside a door", () => {
    const offenders = [...CODE]
      .filter(([f, code]) => !DOORS.has(rel(f)) && DYNAMIC_TYPE_RE.test(code))
      .map(([f]) => rel(f));
    expect(offenders.join("\n")).toBe("");
  });

  it("the door itself still names both (canary)", () => {
    const door = readFileSync(path.join(SRC, "lib/tiptap/orphan-events.ts"), "utf8");
    expect(door).toContain('"virgil-anchor-orphaned"');
    expect(door).toContain('"virgil-textobject-orphaned"');
  });
});

// ── the orphan door ──────────────────────────────────────────────────────────

describe("orphan events have ONE door (task 598)", () => {
  it("no production file outside orphan-events.ts names an orphan event literally", () => {
    const offenders: string[] = [];
    for (const f of trackedFiles("src", /\.tsx?$/)) {
      if (/__tests__|\.test\.tsx?$/.test(f)) continue;
      const r = rel(f);
      if (r === "lib/tiptap/orphan-events.ts") continue;
      const code = commentsStripped(readFileSync(f, "utf8"));
      if (/["'`]virgil-(?:anchor|textobject)-orphaned["'`]/.test(code)) offenders.push(r);
    }
    expect(offenders).toEqual([]);
  });

  it("the door itself still names both (canary)", () => {
    const door = readFileSync(path.join(SRC, "lib/tiptap/orphan-events.ts"), "utf8");
    expect(door).toContain('"virgil-anchor-orphaned"');
    expect(door).toContain('"virgil-textobject-orphaned"');
  });
});
