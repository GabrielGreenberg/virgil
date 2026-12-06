// Pane-drag guardrail — the third grep-allowlist sibling (after
// keystroke-subscriber-guardrail + scroll-reposition-guardrail), covering the
// divider-gesture class from the library-UI refactor
// (MEMO_LIBRARY_UI_REFACTOR_2026_07_11 §P5; doctrine: AGENTS.md "Pane-drag
// stability" + library/AGENTS.md "Perf doctrine").
//
// The law: every pane/divider resize gesture runs on the ONE engine at
// `src/lib/pane-resize/` (`usePaneResizeHandle`) — pointer capture on the
// handle, element-scoped listeners, button gates, missed-release failsafe,
// drag shield, RAF-coalesced imperative apply(), commit-once persistence,
// edge-only LayoutGestureBus. The failure class this kills: a bespoke
// window-listener drag handler that loses its pointerup to an iframe
// (hang + ghost-resume + spurious commit), thrashes per-frame React
// state/store/localStorage, or wedges a park flag forever.
//
//   1. SOURCE-GREP ALLOWLIST — walk BOTH silos (`src/` + `library/`), flag
//      every file that pairs a WINDOW/DOCUMENT-level (incl. `document.body` /
//      `document.documentElement`) `pointermove`/`mousemove`/`touchmove`
//      listener with drag-gesture chrome (a `body.style.cursor` write or any
//      CSS resize cursor token), and assert the flagged set equals
//      `PERMITTED_WINDOW_DRAG_GESTURES`. The engine directory itself is
//      excluded (it is the one sanctioned owner of divider gestures — and its
//      listeners are element-scoped under pointer capture anyway). That
//      parenthesis used to end "…exactly what this grep is steering new code
//      toward", and task 439 retired the claim rather than leaving it standing:
//      the element-scoped shape was steered toward and NOT examined, so
//      `StripButton` took none of the four obligations for as long as it has
//      existed with every leg here green. Leg 5 below is that population.
//   2. RETIRED PRIMITIVES STAY DEAD — the pre-engine gesture plumbing
//      (library/lib/gutter-drag.ts, src/hooks/useDragGap.ts, the
//      `virgil:drag-gap-start/end` window CustomEvents) was deleted; assert no
//      live code references it again.
//
//   3. RESIZEOBSERVER GESTURE CENSUS (both silos since task 837) — every
//      production `new ResizeObserver` under `src/` or `library/` must be on
//      `PERMITTED_GESTURE_RESIZE_OBSERVERS` with a verdict (PARKED /
//      SUPPRESSED / LIVE) and a why. This is the CI teeth for
//      library/AGENTS.md's census and the layout-gesture law: the unparked-RO
//      class (an RO firing per drag frame → per-frame re-solve — R4/task-090
//      in the Library, task 837's figure chrome in the editor) and the
//      measured-chrome class (RO → setState → SVG d-string loop) both need a
//      new RO to land, and none of the other greps sees one.
//
// Like its siblings, the grep is a heuristic — "is this gesture safe" is
// semantic — so the allowlist + per-entry justification is what makes it
// robust: a listed site is human-verified as NOT a pane divider (or as
// engine-conformant: snapshot-at-start geometry, RAF-coalesced transient
// writes, commit-once on release). A NEW unlisted window-listener drag
// gesture FAILS CI; so does a new divider that bypasses the engine, since a
// divider needs the cursor chrome OR the shared `.drag-gap`/`.band-grip`
// handle classes this grep keys on (STYLE_GUIDE's documented authoring path).

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  strip,
  tagAround,
  tagsContaining,
  elementSubtree,
  walkFiles,
} from "./_source-scan";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "../.."); // src/
const LIBRARY = path.resolve(HERE, "../../../library"); // the Library silo
const ENGINE_DIR = path.resolve(SRC, "lib/pane-resize"); // the ONE gesture owner

// ── The permitted window-drag-gesture allowlist ─────────────────────────────
// Repo-relative keys (silo prefix included — one list spans both silos).
// Every entry is human-verified: either it is NOT a pane divider (floats,
// modes, band selection) or its gesture already follows the engine's
// contract (geometry snapshotted at drag start, RAF-coalesced transient
// writes, ONE commit on release, cursor set/cleared on the edges, AND a
// missed-release end edge — capture, a `buttons` bit-test bail, or a blur
// failsafe — so an iframe/focus-loss can't eat the mouseup and ghost-resume
// the gesture). The library silo has NO entries — keep it that way
// (library/AGENTS.md).
const PERMITTED_WINDOW_DRAG_GESTURES: Record<string, string> = {
  "src/components/FloatingPanel.tsx":
    "[cost: per MOVE event = pointer arithmetic + a scheduled frame; per RESIZE event = clamp arithmetic + a scheduled frame, no DOM read; per coalesced FRAME = ONE equality-bailed translate3d (move) or ONE equality-bailed React setPos (resize); per gesture EDGE = one geometry sweep + one React commit + one persist] Floating-window move/edge-resize — a position:fixed float, not a layout pane. MOVE: the shell is moved imperatively by `translate3d` on its own element (composite-only; React renders on edges only and JSX never sets transform — the drop-mode lift-overlay law), dock/viewport geometry is SNAPSHOT once per gesture (`readDockGeometry` + the clamp bounds) and hit-tested as pure arithmetic against `resolveDockTargetByPanelProximity`, and `setPos` + `onChange` commit ONCE on the end edge. RESIZE re-lays-out the hosted body by construction, so there is no composite-only representation to defer — but that argues for a layout write, not for an UNCOALESCED one (the engine's own apply() writes real layout and still coalesces), which is why task 335 closed it: React stays the OWNER of width/height (JSX sets them, so an imperative write would be clobbered by any mid-gesture re-render — the fork the transform is immune to) and the coalescing sits in FRONT of the owner, one equality-bailed `commitPos` per frame through the same door the move's edges use. Both channels cancel their queued frame on the ONE end path, and the release reads `liveRect()` so a gesture whose last frame never ran still persists what the user dragged to. Both take the engine's pointer invariants from `lib/pane-resize/pointer-invariants` (`isPrimaryDragStart` gates both mousedowns; `isMissedRelease` ends the gesture before reading a stray coordinate), and the body cursor is set/cleared on the edges. Task 330 — the pre-330 entry read \"per-move setPos re-renders one small float subtree\", which described the GATE and said nothing about the per-move forced-layout DOM sweep (querySelectorAll + a rect per column, plus a rect PER BAND inside the 80px dock gate) that ran interleaved with those commits. Stated precisely: the commit re-rendered THIS component and rewrote the shell inline left/top (a layout invalidation), not the hosted body — children is built by the parent render, so React's same-element bailout spares that subtree.",
  "src/components/drop-mode/controller.ts":
    "[cost: per MOVE event = two scalar writes + a scheduling bail; ZERO DOM reads; per coalesced FRAME = ONE hitTest at the LIVE pointer (one `document.elementsFromPoint`, one `posAtCoords`, and one block-rect read threaded into the placement builders — wave-2b C8; the bar\'s horizontal extent comes from the gesture-scoped `contentSpanFor` memo since task 351) and at most one equality-bailed React placement commit; per gesture EDGE = one geometry sweep (`move-geometry.ts`), one body-cursor stamp, one commit on release] Drop-a-card placement mode — not a resize gesture, and since task 351 it takes the four bespoke-gesture obligations rather than an exemption from them. The pre-351 tag read \"per move = a 16 ms setTimeout-paced throttle gate\", which described the GATE and was silent about BOTH the sibling call in the same handler (`feedAutoScroll` opened with `scrollEl.getBoundingClientRect()` on every RAW pointer event — a forced layout at 120-240 Hz for a container that cannot move under a held pointer) and the gate\'s own fast branch (the whole hitTest ran SYNCHRONOUSLY inside the mousemove handler, interleaved with the indicator\'s React style write: read -> write -> read per frame, task 330\'s diagnosis one module over). The clock is now rAF with a setTimeout SAFETY NET behind it rather than a bare 16 ms timer: headless / inactive-tab environments throttle rAF to the point of never firing under synthetic events, so the net keeps a slow pointer\'s LAST position from being dropped, and the pass reads the live pointer at frame time rather than the coordinate that scheduled it. The one end path cancels the queued frame and disarms the snapshot. Behavioural contract: `src/components/drop-mode/__tests__/content-drag-move-cost.test.ts`.",
  "src/components/panel-primitives.tsx":
    "[cost: per move = one squared-distance compare (the card-lift threshold detector), then it hands off to FloatWindow and removes itself; markKeyboardNav's list-scoped pointermove/pointerdown pair is one-shot self-removing (one attribute removal); the band handle's className is static] File-level conjunction of three non-divider pieces — the band GESTURE itself runs on usePaneResizeHandle. Since task 333 the lift detector takes both engine predicates, so a swallowed mouseup tears it down instead of leaving it armed to pop a card out on the user's next stray movement.",
  "src/hooks/useDragPosition.ts":
    "[cost: per move = pointer arithmetic + a scheduled frame; per coalesced FRAME = one setPosition on one small fixed panel; per gesture EDGE = one offsetWidth/offsetHeight read] The Preferences window's drag positioner — a position:fixed dialog, not a layout pane; no persistence (position IS the session state), body cursor set/cleared on the edges. Since task 333 it takes BOTH engine predicates from lib/pane-resize/pointer-invariants (`isPrimaryDragStart` gates the mousedown; `isMissedRelease` ends the gesture through the ONE end path, which also cancels the queued frame so no stray coordinate can commit behind it) and snapshots its clamp bounds on the gesture edge in the `MoveGeometry` shape FloatingPanel introduced — the pre-333 RAF body read `panel.offsetWidth`/`offsetHeight` per frame, a forced layout inside the write path for a value that cannot change during the drag.",
  "src/hooks/useMarginEdit.ts":
    "[cost: per move = pointer arithmetic against the drag-start frame rect + a scheduled frame; per coalesced FRAME = two CSS-var writes on the editor column (no read, no equality bail — a var write the browser already de-dupes, on ONE element); per gesture EDGE = one frame-rect snapshot + ONE setLiveMargins commit] Margin-edit guides — engine-conformant by hand: body cursor on the edges, primary-button start gate + missed-release mid-move bail (both IMPORTED from lib/pane-resize/pointer-invariants since task 333 — this file previously hand-wrote twins of both predicates, comments and all) + window-blur failsafe closing the missed-release end edge (a release over the compiled-PDF iframe must not ghost-resume or wedge the cursor). Pre-dates the engine; its 4-side axis tables + opposite-side snap live outside the single-value PaneResizeSpec shape.",
  "src/panels/Outline/focus-band-drag.ts":
    "[cost: per move = pure arithmetic against geometry snapshotted at the gesture edge (rows at mousedown; the scroll container's viewport top per container identity — task 334) plus a live scrollTop read, and a scheduled frame; per coalesced FRAME = one O(rows) nearest-row scan + one transient band paint; per gesture EDGE = the measureRows snapshot + ONE onSnapBoundary commit] Focus-band edge drag (snap-to-row selection, not a pane resize); body cursor on the edges. Since task 185 it also closes the missed-release end edge the way the engine does — it shares the engine's own predicates (lib/pane-resize/pointer-invariants): primary-button start gate + an isMissedRelease(e) mid-move bail that ends before reading the stray coordinate, plus a teardown end path so unmount can't leave the stamp. Extracted out of OutlinePanel.tsx so the gesture is a testable unit. Writing this tag is what surfaced the container `getBoundingClientRect()` it used to run PER MOVE — a forced layout in the write path for an origin that cannot move while the pointer is held, the same shape task 333 took out of useDragPosition's RAF body, and invisible to every other leg here.",
};

// ── The ResizeObserver gesture census (both silos — task 837) ────────────────
// CI teeth for the census in library/AGENTS.md "Pane-drag doctrine" and for
// docs/agents/laws/layout-gesture-stability.md: every production
// `new ResizeObserver` under `src/` or `library/` is listed here with the
// ONE question a continuous layout gesture (pane-divider drag, SplitWithCode
// drag, OS window resize) asks of it — "you may fire every frame of this;
// do you PARK, SUPPRESS, or stay LIVE, and why?" — and the same facts live as
// a comment at the site.
//
// Until task 837 this population was filtered to the library silo, and the
// editor silo's ROs sat only on editor-observer-guardrail's allowlist, which
// asks a DIFFERENT law's question (no deep MO; read-before-write + equality
// bails) and is gesture-blind. So no guard ever asked an editor RO the
// gesture question, and the figure chrome re-solved a full block frame per
// figure per frame of every pane drag for 80 days. One census over both silos
// asks it by construction.
//
// Each entry is `[cost: …] VERDICT — why`, VERDICT one of:
//   PARKED     — the trigger routes through `parkDuringLayoutGesture`
//                (stash, replay once on the end edge);
//   SUPPRESSED — hidden / skipped for the gesture via the bus
//                (`isLayoutGestureActive` / `onLayoutGestureChange` /
//                `useLayoutGestureActive`);
//   LIVE       — deliberately fires mid-gesture; the why must name the reason
//                (the gesture's own owner, an axis the gesture cannot change,
//                visible chrome that must track, a no-read callback) and the
//                equality bail that keeps a no-op fire at a comparison.
// A PARKED / SUPPRESSED verdict is checked against the file (it must reference
// the bus); a LIVE one is a human-verified claim, like every allowlist here.
const PERMITTED_GESTURE_RESIZE_OBSERVERS: Record<string, string> = {
  "src/components/editor-layout/selected-card-placement.ts":
    "[cost: per fire = one comparison of the delivered contentRect height (no DOM read); a non-zero height is a no-op] LIVE — Selection-slide hide detector (task 1179): observes the ONE list scroller of a live slide, and only a zero-height box (pane hidden / panel closed) acts — a pane drag can resize the list mid-gesture but never to zero, so every gesture fire is one comparison.",
  // ── library silo ──
  "library/components/panel-tabs/PanelTabStrip.tsx":
    "[cost: per fire = a scheduled frame; per coalesced FRAME = one flush-right boolean measure behind an equality bail; ZERO fires during a layout gesture] PARKED — Flush-right tuck measure — the ONE surviving chrome RO (whether the active tab sits flush with the body's right edge is a cross-subtree sum CSS can't express); parked via parkDuringLayoutGesture.",
  "library/hooks/useFittedColumns.ts":
    "[cost: per fire = one clientWidth read + an arithmetic fit, behind an equality bail on the column SET; ZERO fires during a gesture] PARKED — which list columns fit; a pane drag settles it once on the end edge.",
  "library/components/LeftList.tsx":
    "[cost: per fire = one equality-bailed setState of the rows-viewport height] LIVE — Rows-viewport measure for the virtualization window. Deliberately unparked: a horizontal gutter drag cannot change the height, so mid-drag fires bail to the same state and cost one comparison.",
  "library/components/RightDetail.tsx":
    "[cost: per fire = a scheduled frame; per coalesced FRAME = one header↔pod rect pin behind a ±0.5px equality gate; ZERO fires during a layout gesture] PARKED — textPodRect pinning — parkDuringLayoutGesture as defense-in-depth behind the PaneFreeze width lock.",
  "library/components/PaperHeader.tsx":
    "[cost: per fire = one boolean threshold read off the delivered borderBoxSize (no DOM read of its own); React bails unless the 560px line is crossed] LIVE — Narrow flag; the header must re-flow at the crossing, and a non-crossing fire is one comparison.",
  "library/hooks/usePgmarkPages.ts":
    "[cost: per fire = a scheduled frame; per coalesced FRAME = an O(pgmarks) chip re-scan whose `pages` array is identity-gated on (label+docY), so consumer memos (PaperRender → EditorPane) hold across a no-op re-scan; ZERO fires during a layout gesture] PARKED — \\pgmark chip re-scan.",
  // ── editor silo ──
  "src/components/figure-chrome-beside.ts":
    "[cost: per fire = a parked-or-scheduled frame; per coalesced FRAME = one column style + rect read, one chrome rect, one `resolveContentEdges` (first-line target only — no marker / optical-centre work) and an equality-bailed boolean setState; ZERO recomputes during a layout gesture, exactly one on its end edge] PARKED — FigureBlockNodeView's 'chrome beside?' fit test per figure, observing the block and its column. The column changes width every frame of a pane drag / window resize, and the chrome is hover-hidden for the whole gesture, so nothing needs the live answer (task 837 — the member that motivated this census).",
  "src/components/panel-primitives.tsx":
    "[cost: per fire = one header rect read behind an equality bail on the `--pc-header-h` write; ZERO reads during a layout gesture, one per card on its end edge] PARKED — PanelCard header height, which only centres the hover-revealed popout overlay; every card in every open panel re-wraps on a width gesture, and no one sees the overlay mid-drag (task 837).",
  "src/hooks/useInTextPositions.ts":
    "[cost: editor RO — per fire = one parked-or-scheduled measure pass; card RO — per fire = O(entries) height bookkeeping read off the delivered entries (no DOM read) + a parked convergence request; ZERO measure passes during a layout gesture, one settle on its end edge] PARKED — both observers: the editor-dom RO fires the geometry park (task 317); the per-card height RO records heights live (the bookkeeping must not be deferred — task 490) and parks only the convergence request (task 837), the accumulate-outside-the-park shape the park's own docblock prescribes.",
  "src/lib/editor-geometry/service.ts":
    "[cost: per fire mid-gesture = one O(observed) all-dirty mark, no measure; off-gesture = a uuid-scoped invalidation + a RAF-coalesced measure] PARKED — the EditorGeometry service's one RO (near-zone blocks + the viewport frame); recompute and viewport refresh both ride parkDuringLayoutGesture, and a mid-gesture delivery collapses to one all-dirty mark instead of a per-entry cascade.",
  "src/components/editor-layout/editor-scrollbar.tsx":
    "[cost: per fire = a parked-or-scheduled frame; per coalesced FRAME = one read-before-write thumb geometry pass behind equality bails] PARKED — custom editor scrollbar thumb; parked via parkDuringLayoutGesture.",
  "src/hooks/useFloatingMenuPosition.ts":
    "[cost: per fire = a parked-or-scheduled frame; per coalesced FRAME = one equality-bailed placement solve] PARKED — floating menu placement follower (LAYOUT_SITE_FLOATING_MENU).",
  "src/components/chrome/tab-strip-occupancy.ts":
    "[cost: per fire = a parked scroll-into-view nudge; ZERO nudges during a layout gesture] PARKED — tab-strip occupancy scroll half; the active-tab nudge waits for the end edge.",
  "src/components/editor-layout/useBarOccupancy.ts":
    "[cost: per fire = O(tabs) natural-width recovery (label scrollWidth/clientWidth) for the tab row only, the other roles read the delivered contentRect; an equality bail per role, and the resolved tier commits only when it FLIPS] LIVE — the Virgil bar's occupancy ladder. A window resize changes the bar width, and the bar is visible chrome whose priority ladder is what keeps protected status from clipping mid-resize; a no-flip fire commits nothing.",
  "src/components/editor-layout/split-with-code.tsx":
    "[cost: container RO — per fire = one setState of a primitive width (React bails on an equal value); natural-width RO — one scrollWidth read, skipped while compressed, equality-bailed] LIVE — the SplitWithCode drag's OWN owner: the compressed-gutter flip and the clip fade derive in render from the live width (the one sanctioned per-frame-state consumer under the pane-drag law), so parking would freeze the gesture it drives.",
  "src/lib/forest/measure-watch.ts":
    "[cost: per fire = a width compare per entry off the delivered contentRect (no DOM read); acts only on a host that ADMITS it measured degraded, which is a 0→non-zero reveal, never a gesture frame] LIVE — the one app-wide 'this forest host had no box when I measured it' watcher; a cleanly measured tree ignores every fire, gesture or not.",
  "src/panels/Outline/OutlinePanel.tsx":
    "[cost: per fire = two offsetTop/offsetHeight reads + an equality-bailed setState, for each of the two overlays (position highlight, focus band)] LIVE — both outline overlays are VISIBLE during a panel drag and sit on rows that re-wrap as the panel narrows, so a parked overlay would sit on the wrong row until release; host-relative (offsetTop inside the scroll container), and a fire whose row did not move bails at the comparison.",
};

// ── The unchromed-resizer allowlist (task 189) ───────────────────────────────
// The POSITIVE half of the class leg above: that leg helps DETECT a bespoke
// gesture, and is structurally blind to the opposite defect — a correct engine
// gesture wearing a hand-rolled LOOK. `usePaneResizeHandle` returns
// `{ onPointerDown, style, aria-hidden, data-pane-resize-* }` and nothing
// visual, so every consumer must put `drag-gap drag-gap-{h,v} band-grip` on the
// element itself (STYLE_GUIDE "Resize gutters", and the engine's own docblock).
// A consumer that genuinely is NOT a pane gutter may wear different chrome —
// but it says so HERE, with why, and it still takes the divider family's tokens
// (`--edge-hover` / `--drag-highlight`), never a one-off accent.
// Keyed `<file>#<handle variable>` — per SITE, not per file, so a file holding
// several handles (LibraryView has three, panel-column two) can't have one of
// them exempted by a chromed sibling.
const PERMITTED_UNCHROMED_RESIZERS: Record<string, string> = {
  "library/components/LeftList.tsx#handle":
    "List-COLUMN boundary in the header row's own grid track, not a pane divider: the shared pill is 28px growing to 44px on drag and the header row is content-height (~24-28px), so `band-grip` would overflow and clip. Wears `.list-col-resizer` (library.css) — a full-track bar on the gutter family's OWN tokens (transparent → --edge-hover on :hover → --drag-highlight on the engine's .dragging class), CSS-driven, no JS hover. Adopting `band-grip` here would first require making the shared pill length-aware (clamp its long axis to the strip's extent), which is a change to chrome shared by the other nine sites and its own task.",
};

// ── The zero-move-guard allowlist (task 470) ─────────────────────────────────
// EMPTY, and it stays that way: a hit is DELETE-it.
//
// "A completed gesture that changed nothing commits nothing" is the engine's
// rule, not a consumer's. It was hand-written at six of ten `commit()`s — the
// SAME predicate (the engine px against that handle's own getValue() snapshot)
// and the SAME remedy (the function the handle already passes as `restore`) —
// and absent at the three `LibraryView` handles and `LeftList`. The three
// Library ones commit a CSS-CLAMPED rendered size, so one accidental click on
// the nav / list / papers divider on a narrow window wrote that clamped width
// into `view-session-store` permanently, forfeiting the grid template's own
// declared re-expand-on-window-grow guarantee. A rule stated identically at
// most call sites and absent at the rest is not an SSOT.
//
// The engine holds both halves it needs (`startValue`, `spec.restore`), so it
// owns the rule now — and this leg is what keeps it owned: the engine was
// never the part that could misbehave, a consumer that re-forks the guard is,
// and a re-forked guard type-checks perfectly and is invisible to every
// behavioural test of the engine (it would simply run BEFORE the engine's own
// branch and be dead code — until someone "simplified" the engine).
const PERMITTED_ZERO_MOVE_GUARDS: Record<string, string> = {};

// ── The announced-separator allowlist (task 189) ─────────────────────────────
// Empty, and that is the statement: Virgil does not yet commit to keyboard /
// screen-reader operation of its dividers (STYLE_GUIDE "Resize gutters" —
// "Accessibility posture"), so no divider may ANNOUNCE itself as one. Four
// library gutters used to carry `role="separator"` + `aria-orientation` +
// `aria-label="Resize …"` — a NAMED, valueless, non-operable splitter: an AT
// user was told a resizer existed in 4 of 10 places, told nothing in the other
// 6, and could operate none of the 15 (10 engine + 5 FloatingPanel edges). The
// half-pattern is worse than silence, so the engine emits `aria-hidden` and the
// hand-rolled roles are gone. An entry here must be a genuinely STATIC,
// non-interactive divider (the structural ARIA role) — never a resize handle;
// a resize handle earns a role by becoming focusable and arrow-operable with
// `aria-valuenow/min/max` wired from its clamp, which is the deferred half.
const PERMITTED_ANNOUNCED_SEPARATORS: Record<string, string> = {
  "src/components/menu/MenuProvider.tsx":
    "NOT a divider: the menu primitive's container states `aria-orientation=\"horizontal\"` for a horizontal `list` menu (the colour popover's swatch row, task 2026-12-06-1704). `menu` is one of the widget roles ARIA defines it on, and this one IS operable — Left/Right rove it — so the announcement is honest. It is emitted only when `layout === \"list\" && orientation === \"horizontal\"`.",
};

// ── The pointer-gesture census (task 333) ────────────────────────────────────
// The BLIND SPOT the chrome census above cannot see, and the reason it is a
// finding rather than an incidental: `detectWindowDragGesture` is a
// CONJUNCTION — a window-level move listener AND drag chrome (a body-cursor
// write, a CSS resize cursor, or the shared handle classes). A whole category
// of window drag wears none of that. A scrollbar thumb sets no cursor; a
// hold-threshold detector (the card lift, the marginalia marker re-anchor, the
// inline-atom grab, the block grab handle) is invisible until it hands off.
// Every one of those installs window `mousemove` + `mouseup` and owns a
// gesture, so every one of them owes the two pointer invariants — and four of
// them silently didn't, for as long as they have existed, with all three
// existing legs green.
//
// So this census asks the WIDER question the law actually asks: *who installs
// a window-level move listener at all?* Chrome is not part of it. Membership
// is not the finding — the two legs after it are:
//
//   INVARIANTS  — a file that also tears down from a pointer RELEASE owns a
//                 gesture, and must REFERENCE `lib/pane-resize/pointer-
//                 invariants`. Allowlist empty: a gesture without the
//                 predicates stays live after a release it never observed.
//   NO TWINS    — and it must not RE-DERIVE them. `e.button !== 0` and
//                 `(e.buttons & 1) === 0` are the two spellings the law names
//                 (docs/agents/laws/pane-drag-stability.md "Pane-drag stability": *it imports these; it does
//                 not re-derive them*). Allowlist empty; nine production sites
//                 carried a twin before task 333.
//
// Deliberately file-level, like its sibling: "is this gesture safe" is
// semantic, so the justification is what carries the verification. A file that
// merely WATCHES the pointer (a hover tracker) is a legitimate entry and says
// so; it is exempt from the invariants leg by construction, since it registers
// no release teardown.
const PERMITTED_WINDOW_POINTER_LISTENERS: Record<string, string> = {
  "src/components/FloatingPanel.tsx":
    "[cost: see the chrome-census entry — per MOVE event pointer arithmetic + a scheduled frame; per RESIZE event clamp arithmetic + a scheduled frame (coalesced since task 335)] Float move + edge resize — the reference implementation of the four bespoke-gesture obligations (task 330). Also on the chrome census above.",
  "src/components/drop-mode/controller.ts":
    "[cost: see the chrome-census entry — per move two scalar writes and a scheduling bail with ZERO DOM reads, per coalesced FRAME one hitTest at the live pointer] Drop-mode placement session — the ONE chokepoint every pointer-driven content drag routes through; commit once on release, `isMissedRelease` bail (with the LayoutGestureBus in the loop, a swallowed mouseup would wedge every parked follower app-wide). Also on the chrome census above.",
  "src/components/drop-mode/pending-session.ts":
    "[cost: per move = one isMissedRelease bit test + two absolute-delta compares against the press origin; no DOM read, no state, no frame] The PENDING drop press (task 1192): every press-started drop producer (margin marker, card drop button, float drop button, stack thumbnail) records its press here and begins its session only past DROP_DRAG_THRESHOLD_PX, so a plain click has no drop-mode side effects and reaches the pressed element. The release edges are `watchHeldPress` (the SSOT: mouseup / missed release / contextmenu / blur); Escape is claimed at window capture. It replaces the marker's own press watcher.",
  "src/components/editor-layout/editor-scrollbar.tsx":
    "[cost: per move = one arithmetic delta + one `row.scrollTop` write; no DOM read, deliberately NOT frame-gated] Scrollbar THUMB drag — the category-defining entry: it wears no drag chrome whatsoever, so the census above is structurally blind to it and it ran with ZERO pointer invariants (not even a button gate) until task 333. Now: primary-button start gate, `isMissedRelease` bail through the one end path. The un-coalesced write is justified rather than inherited: a scroll position is state the browser itself coalesces to one paint, unlike a layout write — which is exactly the argument FloatingPanel's resize branch could not make, and why task 335 made that branch coalesce its own.",
  "src/components/panel-primitives.tsx":
    "[cost: see the chrome-census entry — per move one squared-distance compare, then handoff] Card-lift threshold detector + markKeyboardNav's one-shot list-scoped pointermove. Both invariants since task 333. Also on the chrome census above.",
  "src/hooks/useDragPosition.ts":
    "[cost: see the chrome-census entry — per move pointer arithmetic + a scheduled frame, one setPosition per frame] The Preferences window's drag positioner — gesture-edge geometry snapshot, both invariants. Also on the chrome census above.",
  "src/hooks/useMarginEdit.ts":
    "[cost: see the chrome-census entry — per move arithmetic + a scheduled frame, CSS-var writes per frame] Margin-edit guides — engine-conformant by hand, both invariants IMPORTED since task 333. Also on the chrome census above.",
  "src/lib/tiptap/inline-atom-grab.ts":
    "[cost: per move = one squared-distance compare until the 8px threshold; after handoff the drop-mode controller owns the pointer and this handler does nothing per event] Inline-atom grab. The bail is PRE-threshold only, which is this handler's exclusive ownership window — post-threshold the controller carries its own bail, so ending it from here would commit the drop at a stale coordinate.",
  "src/panels/Outline/focus-band-drag.ts":
    "[cost: see the chrome-census entry — per move arithmetic against gesture-edge geometry + a scheduled frame, one nearest-row scan + band paint per frame] Focus-band edge drag (snap-to-row selection) — both invariants since task 185. Also on the chrome census above.",
  "src/text-objects/LiftHost.tsx":
    "[cost: per move = one containsContentZone arithmetic test against the geometry service's cached viewport frame + a scheduled frame; per coalesced FRAME = ONE equality-bailed translate3d across the overlay's two portal nodes; React renders on EDGES only (ghost↔popout flips, document leave)] The shared post-threshold lift host: overlay state, window listeners and the terminal policy for every block/text-object lift. Carries `isMissedRelease`, and its one end path cancels the queued frame so a bailed gesture cannot commit a coordinate behind itself. The equality bail landed in task 334 — this copy of the translate channel had none while its `FloatingPanel` twin had carried one since task 330, which is the divergence that task filed: a parked cursor (a hold over a drop target, or drag auto-scroll re-running the hit-test at a still pointer) rewrote both nodes' transform per frame for a delta that had not changed. Behavioural contract: `src/text-objects/__tests__/lift-overlay-motion-cost.test.tsx`.",
  "src/text-objects/TextObjectGrabHandle.tsx":
    "[cost: per move = one squared-distance compare (the gesture half, pre-threshold); the hover tracker resolves the pointed-at block through the geometry service's cached `blocksAtY` bands, RAF-coalesced, with the legacy O(doc) `[data-uuid]` rect sweep surviving only under the `virgil:geom-hover` kill-switch] TWO listeners, and they are different animals. (a) The grab handle's hold-threshold detector — both invariants since task 333, the bail PRE-threshold only for the same reason inline-atom-grab's is (LiftHost owns the gesture after handoff). (b) A permanent `document` mousemove HOVER tracker that resolves which block the handle should point at: not a gesture, registers no release teardown, and therefore outside the invariants leg by construction.",
};

// ── The ELEMENT-scoped pointer-gesture census (task 439) ────────────────────
// The blind spot the census above cannot see, and the second time this file
// has had to be widened out of its own MECHANISM. Task 333 widened the chrome
// conjunction into "who installs a WINDOW-level move listener at all" — and
// that is still a mechanism, not the question. A held gesture written with
// React element handlers plus `setPointerCapture` installs no window listener
// whatsoever, so it is invisible to every leg above; the docblock at the top of
// this file even holds that shape up as a virtue ("its listeners are
// element-scoped under pointer capture anyway, exactly what this grep is
// steering new code toward"), i.e. the census RECOMMENDED the shape it could
// not examine. `StripButton` — the panel-rail icon drag — sat there taking
// NONE of the four obligations for as long as it has existed, with every leg
// in this file green (task 439). This is task-404's lesson verbatim: discover
// a census's population by the QUESTION, not by the MECHANISM.
//
// The question is "who owns a HELD pointer gesture", and the two element-scoped
// spellings of that are: a file that takes POINTER CAPTURE (which is the whole
// point of capture — to keep receiving a pointer the user is holding), or a
// single JSX element that pairs a press handler with a move/release handler.
// Same allowlist discipline, same `[cost: …]` tag rule, and the invariants leg
// below is shared with the window census: it is the same claim.
const PERMITTED_ELEMENT_POINTER_GESTURES: Record<string, string> = {
  "src/components/editor-layout/drag-drop.tsx":
    "[cost: per MOVE event = one absolute-delta compare against the press origin + one scalar write + a scheduling bail, with ZERO DOM reads; per coalesced FRAME = ONE equality-bailed translate3d on the ghost + ONE equality-bailed translate3d (and, only on a side crossing, a width) on the drop indicator, both resolved as pure arithmetic over the snapshot; per gesture EDGE = ONE geometry sweep (the strip resolve + a rect per icon) and ONE `onMove` commit] The strip-icon drag — a panel REORDER, not a pane resize, and the category-defining entry for this census exactly as the scrollbar thumb is for the window one: it installs no window listener at all, so the two legs above are structurally blind to it. Since task 439 it takes both invariants from `lib/pane-resize/pointer-invariants` (`isPrimaryDragStart` gates the pointerdown, so a right-press can no longer fall through `onPointerUp` and toggle the panel beside the context menu the same press opens; `isMissedRelease` ends the gesture through the ONE teardown BEFORE the event's coordinate is read, so a press whose release the button never saw can no longer be resumed by a later HOVER into a phantom drag that takes document-wide pointer capture with nothing pressed) and the other two obligations with them: the strip geometry is SNAPSHOT on the threshold edge behind a lazy `geometry()` door BOTH the hover and the release read (re-armed off the LayoutGestureBus SET channel), and the move path schedules at most one rAF whose teardown cancels it. The eased `top`/`left` on the drop indicator — a main-thread LAYOUT animation restarted on most frames of a drag through a dense strip — is retired for `transform`.",
};

/** Empty, and that is the statement: a file that owns a pointer gesture takes
 *  the two predicates from the engine's SSOT. An entry here would have to
 *  explain how a gesture survives a release it never observed. */
const PERMITTED_INVARIANT_FREE_GESTURES: Record<string, string> = {};

/** Empty likewise. A hand-written twin is the "never re-derive" half of the
 *  law (docs/agents/laws/pane-drag-stability.md "Pane-drag stability"), and it is how the four gestures task
 *  333 fixed drifted: each looked complete at its own site while agreeing with
 *  the engine on the start gate and not on the release. MIGRATE it, never list
 *  it. */
const PERMITTED_REDERIVED_INVARIANTS: Record<string, string> = {};

// ── The re-derived-key-claim allowlist (task 471) ────────────────────────────
// EMPTY, same posture as its two siblings above: a hit is IMPORT-it.
//
// `claimGestureKey` is the THIRD rule in `pointer-invariants.ts`, and it earned
// its place the way the first two did — by being absent. The engine cancelled a
// divider drag from a `window` CAPTURE Escape listener and claimed nothing, so
// ONE press also reached `useMarginEdit`'s `window` BUBBLE cancel (which drops
// every margin the user has dragged and not yet Saved) and `system-dialog`'s
// `document` CAPTURE handler (which deliberately ignores `defaultPrevented`, so
// only stopPropagation reaches it — which is why the claim is the PAIR).
//
// The rule is one line, which is exactly why it must not be copied: the value
// is in the docblock beside it — WHY a gesture outranks every other key owner,
// and the stated limit that it claims PROPAGATION and not the target, so a
// same-target same-phase listener still runs and `stopImmediatePropagation()`
// is deliberately NOT used.
const PERMITTED_REDERIVED_KEY_CLAIMS: Record<string, string> = {};

// ── The POSITIVE half of the key-claim law (task 504) ───────────────────────
// `PERMITTED_REDERIVED_KEY_CLAIMS` above is a NEGATIVE census: it asks whether
// a gesture that DOES claim spells the claim by hand. It is structurally blind
// to the failure that actually shipped twice — a gesture-scoped key handler
// that claims NOTHING AT ALL, which spells no banned form and reads as
// ordinary code. The engine sat that way until task 471 and the drop-mode
// controller until task 504, and neither leg in this file could see either.
//
// So this list answers the question that would have caught both: a keydown
// handler whose lifetime IS the pointer gesture's — registered with the move
// listeners and torn down on the same end path — must call `claimGestureKey`.
// A gesture is the innermost transient thing on screen; one press ends exactly
// one thing.
//
// EMPTY, and staying that way: a hit is CLAIM-it. There is no true statement
// of the form "this gesture-scoped key handler must let the press travel on"
// — a handler that genuinely wants the key shared is not gesture-scoped, and a
// MODE-level handler (`useMarginEdit`'s Escape) is excluded by construction
// rather than by allowlist, because its listener does not die with a gesture.
const PERMITTED_UNCLAIMED_GESTURE_KEYS: Record<string, string> = {};

// ── The Escape-ANSWER census (task 1167) ─────────────────────────────────────
// The two key-claim legs above ask about key handlers that EXIST. Both are
// structurally blind to a gesture with NO key handler at all — which is what
// the Outline focus-band edge drag shipped as until task 1167: it took the
// engine's two pointer invariants and not its third, so Escape mid-drag did
// nothing and the next mouseup committed the boundary anyway ("Escape means
// cancel", docs/agents/laws/escape-means-cancel.md).
//
// So every held pointer gesture either cancels on Escape through a
// gesture-scoped, claimed key handler (the task-504 population), or is listed
// here saying WHY it has no Escape of its own. Each entry opens with ONE
// verdict tag, and the tag is the classification:
//
//   [hands-off: …]         a threshold detector / host whose session is ended
//                          by an owner that DOES answer Escape (the drop-mode
//                          controller), so a second answer would end it twice;
//   [no-durable-commit: …] the gesture writes only session state the user can
//                          move straight back (a scroll offset, a dialog's
//                          on-screen position) — nothing outlives it to cancel;
//   [mode-owned: …]        the gesture stages into an enclosing MODE whose own
//                          Escape abandons the whole staged session.
//
// There is no "not done yet" verdict (task 1617). Task 1167 had a fourth,
// `[owed: …]`, for a durable commit with no Escape cancel; its two rows (the
// float move/resize and the strip-icon reorder) sat unrouted for months while
// the census read green. A held gesture that commits durably answers Escape —
// it is not parked here.
//
// A new gesture lands RED here until it answers. Prefer wiring the Escape
// (window capture keydown + `claimGestureKey` + the one end path's non-commit
// branch — focus-band-drag.ts is the smallest worked example) over listing it.
const PERMITTED_ESCAPELESS_GESTURES: Record<string, string> = {
  "src/components/panel-primitives.tsx":
    "[hands-off: the card-lift threshold detector hands the pointer to the lift host / drop-mode session before anything commits; markKeyboardNav's one-shot pointermove clears a paint attribute and commits nothing]",
  "src/lib/tiptap/inline-atom-grab.ts":
    "[hands-off: pre-threshold it commits nothing; post-threshold the drop-mode controller owns the pointer AND Escape (its own docblock lists Escape as one of the session's four endings)]",
  "src/text-objects/LiftHost.tsx":
    "[hands-off: the lift overlay rides a drop-mode session, and that session's Escape (the controller's claimed handler) is one of the endings this host already tears down on]",
  "src/components/editor-layout/editor-scrollbar.tsx":
    "[no-durable-commit: the thumb drag writes only a scroll offset — no document, preference or layout state outlives the gesture]",
  "src/hooks/useDragPosition.ts":
    "[no-durable-commit: the Preferences window's on-screen position IS session state and is never persisted]",
  "src/hooks/useMarginEdit.ts":
    "[mode-owned: guide drags stage into the margin-edit session's liveMargins; nothing is written until Save, and the MODE's own Escape (mirroring its Cancel button) abandons the whole staged session]",
};

const ESCAPE_VERDICT_TAG = /^\[(hands-off|no-durable-commit|mode-owned): \S/;

// ── The allowlist registry + the [cost: …] tag rule (task 334) ───────────────
// `keystroke-subscriber-guardrail` has enforced a `[cost: …]` prefix on every
// justification in every one of its allowlists since Wave-4 P6; this file
// carried the convention (task 330's FloatingPanel entry opens with one) and
// enforced it nowhere, so it read as a rule and was a habit. Two of the five
// pre-334 entries in the drag census, and all five ResizeObserver entries,
// described the MECHANISM and never the per-event cost — the same gate-not-
// callback shape that let `float-sync` sit on the keystroke list for a year.
//
// What the tag buys here is not tidiness. Writing one for
// `focus-band-drag.ts` is what surfaced the `getBoundingClientRect()` it ran
// PER MOVE, which no leg in this file can see: the chrome census asks who
// installs a listener, the pointer census asks whether it takes the
// invariants, and neither asks what a move COSTS. A sentence that must name
// the per-event and per-frame cost separately is the cheapest instrument that
// asks.
//
// Membership is DISCOVERED from this file's own source rather than hand-listed
// below — a hand list inside the guard that outlaws hand lists is the task-260
// defect one level up, and it would sit green while a sixth allowlist was
// added with untagged entries. `cost: false` is a real answer for a list whose
// justifications answer a different question (a LOOK, an a11y ROLE, a safety
// argument), and it must say which.
type AllowlistFacet =
  | { readonly cost: true }
  | { readonly cost: false; readonly why: string };

const ALLOWLISTS: Record<
  string,
  { readonly list: Record<string, string> } & AllowlistFacet
> = {
  PERMITTED_WINDOW_DRAG_GESTURES: {
    list: PERMITTED_WINDOW_DRAG_GESTURES,
    cost: true,
  },
  PERMITTED_GESTURE_RESIZE_OBSERVERS: {
    list: PERMITTED_GESTURE_RESIZE_OBSERVERS,
    cost: true,
  },
  PERMITTED_WINDOW_POINTER_LISTENERS: {
    list: PERMITTED_WINDOW_POINTER_LISTENERS,
    cost: true,
  },
  PERMITTED_ELEMENT_POINTER_GESTURES: {
    list: PERMITTED_ELEMENT_POINTER_GESTURES,
    cost: true,
  },
  PERMITTED_UNCHROMED_RESIZERS: {
    list: PERMITTED_UNCHROMED_RESIZERS,
    cost: false,
    why: "answers a LOOK question (why this handle wears different chrome), not a cost one — its gestures all run on the engine, whose per-frame cost is the engine's to state",
  },
  PERMITTED_ZERO_MOVE_GUARDS: {
    list: PERMITTED_ZERO_MOVE_GUARDS,
    cost: false,
    why: "answers a COMMIT-POLICY question (why this consumer re-derives a rule the engine owns); empty and staying that way — a hit is DELETE-it, and its gestures all run on the engine, whose per-frame cost is the engine's to state",
  },
  PERMITTED_ANNOUNCED_SEPARATORS: {
    list: PERMITTED_ANNOUNCED_SEPARATORS,
    cost: false,
    why: "answers an a11y SEMANTICS question (why this file may announce an orientation/separator); its one entry is the menu primitive's operable horizontal-list orientation, a static attribute with no per-event cost at all",
  },
  PERMITTED_INVARIANT_FREE_GESTURES: {
    list: PERMITTED_INVARIANT_FREE_GESTURES,
    cost: false,
    why: "answers a SAFETY question (how a gesture survives a release it never observed); empty and staying that way — a hit is MIGRATE-it",
  },
  PERMITTED_REDERIVED_INVARIANTS: {
    list: PERMITTED_REDERIVED_INVARIANTS,
    cost: false,
    why: "answers the same SAFETY question from the no-twins side; empty likewise",
  },
  PERMITTED_REDERIVED_KEY_CLAIMS: {
    list: PERMITTED_REDERIVED_KEY_CLAIMS,
    cost: false,
    why: "answers a KEY-OWNERSHIP question (why a gesture-owning file spells its own preventDefault+stopPropagation pair instead of claimGestureKey); empty likewise — a hit is IMPORT-it, and a keydown handler has no per-frame cost to state",
  },
  PERMITTED_ESCAPELESS_GESTURES: {
    list: PERMITTED_ESCAPELESS_GESTURES,
    cost: false,
    why: "answers a KEY-OWNERSHIP question (why a held gesture has no Escape cancel of its own) — each entry opens with an Escape verdict tag instead; a gesture with no key handler has no per-event key cost to state",
  },
  PERMITTED_UNCLAIMED_GESTURE_KEYS: {
    list: PERMITTED_UNCLAIMED_GESTURE_KEYS,
    cost: false,
    why: "answers the SAME key-ownership question from the positive side (why a gesture-scoped key handler answers a press without claiming it); empty and staying that way — a hit is CLAIM-it, and a gesture-scoped keydown fires once per press, never per frame",
  },
};

/** Strip comments so doctrine prose (this repo documents the banned call
 *  forms heavily) can't read as a live gesture. Strings are KEPT: every needle
 *  in this file lives inside one (a `className`, a `role`, a cursor token).
 *
 *  Delegated to the repo's ONE scanner rather than the two-regex chain this
 *  replaced. That chain stripped BLOCK comments before LINE comments, so a
 *  `/*` inside a `//` line opened a phantom block that ran to the next `*` `/`
 *  anywhere in the file — measured at 5,575 characters swallowed out of one
 *  real source file here. For a census whose verdict is an EMPTY set, silently
 *  deleting source is the unsafe direction, and it is exactly task 202b's
 *  runaway. No needle flips today; this closes it before one does. */
export function stripComments(source: string): string {
  return strip(source, true);
}

export { tagAround, tagsContaining, elementSubtree };

/* The JSX tag scanner these censuses run on lives in the repo's ONE source
 * scanner beside `strip` — see `_source-scan.ts` for why each of its three
 * properties is load-bearing. Re-exported here because this file was its
 * first home and the pin below reads them from it. */

/**
 * The guarded class as a machine-detectable conjunction: a file that
 * (a) attaches a WINDOW- or DOCUMENT-level `pointermove`/`mousemove`/`touchmove`
 * listener — including on `document.body` / `document.documentElement`, which
 * are window-level in every way that matters to the law (the engine owns its
 * pointer via capture with ELEMENT-scoped listeners on the handle instead) —
 * and (b) carries drag-gesture chrome: a `document.body`/`documentElement`
 * cursor write, ANY CSS resize cursor token (`col`/`row`/`ns`/`ew`/`n`/`e`/`s`/
 * `w`/`ne`/`nw`/`se`/`sw`/`nesw`/`nwse`-resize), OR the shared divider handle
 * classes (`.drag-gap[-v|-h]` / `.band-grip`). The class leg is load-bearing:
 * the repo's divider cursors live in those CSS classes (globals.css) and
 * STYLE_GUIDE tells authors to style a divider with them — a bespoke divider
 * written the documented way carries no cursor token of its own, and only
 * this leg catches it. File-level on purpose — the allowlist + justification
 * closes the semantic gap.
 *
 * Each alternation is deliberately as wide as the behavior it stands for — a
 * `document.body` listener, a touch-driven divider, or a corner-resize cursor
 * are all the same class as far as the law is concerned, and a narrower regex
 * would let those idioms pass CI silently (task 187 — the same guard-narrower-
 * than-its-doctrine shape as task 169's `check-radius-tokens.mjs`).
 */
/** A file that spreads a real engine handle onto an element it renders. */
export function detectEngineConsumer(source: string): boolean {
  return /\busePaneResizeHandle\s*\(/.test(stripComments(source));
}

/** One engine handle, resolved to the element(s) its props are spread onto. */
export interface HandleSite {
  /** The `const <varName> = usePaneResizeHandle({…})` binding. */
  varName: string;
  /** Every open tag carrying `{...varName}` — normally exactly one. */
  tags: string[];
  /** Does EVERY such tag wear the shared grip chrome? */
  chromed: boolean;
}

/**
 * Every engine handle in a file, PER SITE — not per file.
 *
 * The per-file form this replaced was wrong in both directions at once. It said
 * "chromed" for a file that merely MENTIONS `band-grip` anywhere (a
 * `querySelector(".band-grip")` would do it), and — the reachable one — it let
 * a file with several handles be exempted by a single chromed sibling:
 * `LibraryView.tsx` holds three and `panel-column.tsx` two, so the original
 * `--accent` drift was catchable only by the accident that `LeftList.tsx`
 * happens to hold exactly one. Asking per spread site removes both.
 */
export function engineHandleSites(source: string): HandleSite[] {
  const src = stripComments(source);
  const names = [...src.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*usePaneResizeHandle\s*\(/g)]
    .map((m) => m[1]);
  return names.map((varName) => {
    const tags = tagsContaining(
      src,
      new RegExp(`\\{\\s*\\.\\.\\.\\s*${varName}\\s*\\}`),
    );
    return {
      varName,
      tags,
      chromed: tags.length > 0 && tags.every((t) => /\bband-grip\b/.test(t)),
    };
  });
}

/** One engine handle's `commit:` property, resolved to its parameter name and
 *  its whole body — expression-bodied (`commit: (px) => setLayout(…)`) and
 *  block-bodied (`commit: (px) => { … }`) alike, since the repo uses both. */
export interface CommitSite {
  /** The `const <varName> = usePaneResizeHandle({…})` binding. */
  varName: string;
  /** The commit callback's single parameter, as written (`px`, `delta`). */
  param: string;
  /** Everything after the `=>`, brace/paren-balanced. */
  body: string;
}

/**
 * Every engine handle's commit body in a file, PER SITE — the same per-handle
 * granularity the chrome census earned, and for the same reason: `LibraryView`
 * holds three handles and `panel-column` two, so a per-FILE answer would let
 * one drifting commit be exempted by a well-behaved sibling.
 *
 * Scanned by balancing delimiters rather than by regex: an expression body
 * (`setLayout({ navWidth: Math.round(px) })`) contains both braces and commas,
 * so a `[^,]*` or `[^}]*` cut truncates it mid-argument and the guard goes
 * blind on exactly the three sites the defect lived at.
 */
export function engineCommitSites(source: string): CommitSite[] {
  const src = stripComments(source);
  const out: CommitSite[] = [];
  const call = /\b(?:const|let)\s+(\w+)\s*=\s*usePaneResizeHandle\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = call.exec(src))) {
    const varName = m[1];
    const spec = balancedFrom(src, m.index + m[0].length - 1); // at the "("
    if (!spec) continue;
    const commit = /\bcommit\s*:\s*\(\s*(\w+)\s*\)\s*=>\s*/.exec(spec);
    if (!commit) continue;
    const bodyStart = commit.index + commit[0].length;
    const body =
      spec[bodyStart] === "{"
        ? (balancedFrom(spec, bodyStart) ?? "")
        : expressionUntilComma(spec, bodyStart);
    out.push({ varName, param: commit[1], body });
  }
  return out;
}

/** The delimiter-balanced slice starting AT an opening `(`/`{`/`[`, inclusive
 *  of both ends. Null when it never closes (a truncated scan is the unsafe
 *  direction for a census whose verdict is an EMPTY set — say so instead). */
function balancedFrom(src: string, open: number): string | null {
  const pairs: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
  const stack: string[] = [];
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(src, i);
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return src.slice(open, i + 1);
    }
  }
  return null;
}

/** An arrow's EXPRESSION body: everything up to the comma (or the object's
 *  closing brace) at depth 0. */
function expressionUntilComma(src: string, start: number): string {
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(src, i);
      continue;
    }
    if (c === "(" || c === "{" || c === "[") depth += 1;
    else if (c === ")" || c === "]") depth -= 1;
    else if (c === "}") {
      if (depth === 0) return src.slice(start, i);
      depth -= 1;
    } else if (c === "," && depth === 0) return src.slice(start, i);
  }
  return src.slice(start);
}

/** Index of the string literal's closing quote (template substitutions are
 *  irrelevant here — nothing this census reads lives inside one). */
function skipString(src: string, open: number): number {
  const quote = src[open];
  for (let i = open + 1; i < src.length; i += 1) {
    if (src[i] === "\\") {
      i += 1;
      continue;
    }
    if (src[i] === quote) return i;
  }
  return src.length;
}

/**
 * Does this commit body compare its OWN parameter for equality — i.e. re-derive
 * the engine's zero-move rule (task 470)?
 *
 * The needle is the comparison, not the remedy: every one of the six retired
 * copies was `if (px === <snapshot>) { restore(); return; }` or its `!==`
 * inverse, and a future fork could spell the remedy any way at all while the
 * predicate stays the same shape. Deliberately narrow to the commit's own
 * parameter: a commit comparing two OTHER values is answering a different
 * question and is not this rule.
 */
export function rederivesZeroMoveGuard(site: CommitSite): boolean {
  const p = site.param.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:\\b${p}\\s*[!=]==)|(?:[!=]==\\s*\\b${p}\\b)`).test(site.body);
}

/**
 * A divider that ANNOUNCES itself. Two literal JSX spellings of the role (bare
 * string, braced string) plus any `aria-orientation`, which is the half of the
 * pre-189 shape that could otherwise survive alone — and which ARIA only
 * defines on widget roles (separator, scrollbar, slider, toolbar, tablist,
 * listbox, menu, radiogroup), none of which Virgil implements operably yet. So
 * a hit is a real question either way, and the allowlist is where the answer
 * goes.
 *
 * NOT detected, stated so no reviewer over-trusts it: a computed role
 * (`role={vert ? "separator" : undefined}`, `role={ROLE_SEP}`) and a spread
 * object (`{...{ role: "separator" }}`) — the last is pinned as a fixture
 * below rather than papered over.
 */
export function detectAnnouncedDivider(source: string): boolean {
  const src = stripComments(source);
  return (
    /\brole\s*=\s*\{?\s*["']separator["']/.test(src) ||
    /\baria-orientation\s*=/.test(src)
  );
}

/** This repo's own markers for a bespoke (engine-less) drag hit-zone. */
const DRAG_ZONE_MARKER = /\bdata-(?:resize-edge|margin-guide)\b/;
const RESIZE_CURSOR =
  /\b(?:col|row|nesw|nwse|ne|nw|se|sw|ns|ew|n|e|s|w)-resize\b/;

/**
 * The bespoke twin of the announcement defect: a bare `<div>`/`<span>` drag
 * hit-zone carrying an `aria-label`. Such an element's implicit role is
 * `generic`, which ARIA PROHIBITS from being named — so the label is INERT: it
 * announces nothing while reading, to every developer after you, as an a11y
 * contract. Two live families had it (FloatingPanel's five edges; EditorPane's
 * four margin guides), neither operable by keyboard.
 *
 * A zone is recognized by this repo's own markers OR by a resize cursor in the
 * tag, and only flagged when it is a bare element with no `role` and no
 * `tabIndex` — an element that declares either has made a claim this census is
 * not entitled to second-guess.
 */
export function findInertlyLabeledDragZones(source: string): string[] {
  const src = stripComments(source);
  const candidates = new Set([
    ...tagsContaining(src, DRAG_ZONE_MARKER),
    ...tagsContaining(src, RESIZE_CURSOR),
  ]);
  return [...candidates].filter(
    (t) =>
      /^<(?:div|span)\b/.test(t) &&
      /\baria-label\s*=/.test(t) &&
      !/\brole\s*=/.test(t) &&
      !/\btabIndex\b/.test(t),
  );
}

/**
 * A window/document-level MOVE listener, chrome or no chrome — the widened
 * question of the pointer-gesture census (task 333). Same receiver set and
 * same event alternation as the conjunction below, which reads it, so the two
 * censuses can never disagree about what counts as a window-level move.
 */
export function detectWindowMoveListener(source: string): boolean {
  return WINDOW_LEVEL_MOVE.test(stripComments(source));
}

/**
 * ...and a teardown scoped to a pointer RELEASE. That is what separates a
 * GESTURE (a press the user is holding, which must survive a release it never
 * observes) from a permanent hover WATCHER, which has no release to miss and
 * therefore owes no invariants. Deliberately generous — any window/document
 * `mouseup`/`pointerup`/`touchend` registration counts, since a gesture that
 * ends some OTHER way is exactly the shape that must not slip through.
 */
export function detectPointerReleaseTeardown(source: string): boolean {
  const code = stripComments(source);
  return (
    /(?:window|document)(?:\.body|\.documentElement)?\.addEventListener\(\s*["'](?:mouseup|pointerup|touchend)["']/.test(code) ||
    // The SSOT's held-press end edge (mouseup / missed release / contextmenu /
    // blur) is a release teardown too — task 1192's pending drop press ends
    // through it, and a census blind to it would lose that gesture.
    /\bwatchHeldPress\(/.test(code)
  );
}

/** Does the file take its predicates from the ONE source? */
export function referencesPointerInvariants(source: string): boolean {
  return /\bpane-resize\/pointer-invariants\b/.test(stripComments(source));
}

/** A press handler, and the two handlers that only a HELD pointer produces. */
const REACT_PRESS = /\bon(?:Pointer|Mouse)Down\s*=/;
const REACT_HOLD = /\bonPointer(?:Move|Up)\s*=/;
const POINTER_CAPTURE = /\.setPointerCapture\s*\(/;

/**
 * An ELEMENT-scoped held gesture (task 439) — the population the window census
 * above cannot reach. Two spellings, and the fragments are returned so a
 * failure names which one fired:
 *
 *  - the file takes POINTER CAPTURE, whose entire purpose is to keep receiving
 *    a pointer the user is holding;
 *  - a single JSX element pairs a press handler with a move/release handler,
 *    which is a held gesture written the React way.
 *
 * Element-scoped rather than file-scoped for the second spelling: a file where
 * one element has `onPointerDown` and an unrelated one has `onPointerUp` is
 * two independent handlers, not a gesture, and the JSX scanner reads a tag to
 * its REAL end so the repo's dominant `onPointerDown={(e) => …}` idiom cannot
 * truncate it at the arrow.
 */
export function findElementPointerGestures(source: string): string[] {
  const src = stripComments(source);
  const hits: string[] = [];
  if (POINTER_CAPTURE.test(src)) hits.push("setPointerCapture(");
  for (const tag of tagsContaining(src, REACT_PRESS)) {
    if (REACT_HOLD.test(tag)) hits.push(/^<[\w.-]*/.exec(tag)?.[0] ?? tag);
  }
  return hits;
}

export function detectElementPointerGesture(source: string): boolean {
  return findElementPointerGestures(source).length > 0;
}

/**
 * A RE-DERIVED invariant: the two spellings the law names. `button !== 0` /
 * `button === 0` is `isPrimaryDragStart` written out; `buttons & 1` and
 * `buttons === 0` are `isMissedRelease` written out (the second is the
 * subtly-wrong variant the SSOT's own docblock exists to explain — it keeps a
 * button-up drag tracking while a second button is chorded).
 *
 * Returns the offending fragments so a failure names them. Comments are
 * stripped and literals KEPT, as everywhere in this file: the drift lives in
 * code, and this repo documents the banned forms heavily.
 */
export function findRederivedInvariants(source: string): string[] {
  const src = stripComments(source);
  return [
    ...src.matchAll(
      /\bbuttons\s*&\s*1|\bbuttons\s*===?\s*0|\bbutton\s*!==?\s*0|\bbutton\s*===?\s*0/g,
    ),
  ].map((m) => m[0]);
}

/**
 * A RE-DERIVED KEY CLAIM (task 471): a `preventDefault()` + `stopPropagation()`
 * pair inside a GESTURE-SCOPED key handler, written out instead of taken from
 * `claimGestureKey`.
 *
 * Scoped to handlers registered with `window`/`document.addEventListener("keydown"|
 * "keyup", <name>)`, resolved to `<name>`'s declaration and brace-matched — NOT
 * to every `preventDefault` in a file the pointer censuses happen to name. Both
 * looser shapes were tried and both were wrong on this tree, measured:
 *
 *   - a bare proximity window over the whole file indicted four gesture files
 *     and `useMarginEdit`, on `preventDefault`s sitting near an unrelated
 *     `stopPropagation` in a DRAG handler;
 *   - adding "…and a `.key` comparison nearby" still indicted `Marginalia` and
 *     `panel-primitives`, whose hits are real key claims on a leaf `<button>`
 *     (`onKeyDown={…}` in JSX, the marginalia marker's Delete/Backspace and the
 *     card delete key). Those are COMPONENT key handlers, not gesture-scoped
 *     ones — a button that owns its own key press is not the rule this states,
 *     and `card-delete-key-door.test.ts` is where that question lives.
 *
 * The pair is the needle, and requiring BOTH is what keeps it an EMPTY set: a
 * lone `preventDefault()` is ordinary (`useMarginEdit`'s MODE-level Escape is
 * one, and a mode is deliberately not a claimant), while the pair means "this
 * press is mine and stops here" — the claim the SSOT publishes with its
 * rationale and its stated limit attached.
 *
 * Stated limit: only the `addEventListener` form with a NAMED handler is
 * resolved; an inline arrow registration would be invisible. No gesture in
 * either silo writes one today (they all need the reference back for teardown),
 * which is exactly why the form is the right key.
 */
export function findRederivedKeyClaims(source: string): string[] {
  const src = stripComments(source);
  const hits: string[] = [];
  const seen = new Set<string>();
  const reg = /(?:window|document)\.addEventListener\(\s*["']key(?:down|up)["']\s*,\s*(\w+)/g;
  let m: RegExpExecArray | null;
  while ((m = reg.exec(src))) {
    const name = m[1];
    if (seen.has(name)) continue;
    seen.add(name);
    // Shared with the POSITIVE census below, so the two can never disagree
    // about which text is "the handler".
    const body = resolveHandlerBody(src, name);
    if (!body) continue;
    if (/\.preventDefault\s*\(/.test(body) && /\.stopPropagation\s*\(/.test(body)) {
      hits.push(`${name}: ${body.replace(/\s+/g, " ").slice(0, 120)}`);
    }
  }
  return hits;
}

/**
 * The TEARDOWN of a listener only a HELD pointer produces. Deliberately
 * receiver-agnostic — the engine's are element-scoped under pointer capture
 * (`el.removeEventListener("pointermove", …)`) while the drop-mode
 * controller's are on `window` — because the question is "does this end path
 * end a pointer gesture?", not "where was the gesture listening?".
 */
const POINTER_LISTENER_TEARDOWN =
  /\.removeEventListener\(\s*["'](?:pointermove|mousemove|touchmove|pointerup|mouseup|touchend|pointercancel|lostpointercapture)["']/;

/**
 * The `{…}` blocks ENCLOSING `index`, innermost first. Scanned FORWARD with
 * the file's own string-skipper, never backwards by counting braces: a brace
 * inside a string literal would silently reshape every region, and literals
 * are KEPT here (as everywhere in this file).
 */
function enclosingBlocks(src: string, index: number): Array<{ open: number; text: string }> {
  const stack: number[] = [];
  const out: Array<{ open: number; text: string }> = [];
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(src, i);
      continue;
    }
    if (c === "{") stack.push(i);
    else if (c === "}") {
      const open = stack.pop();
      if (open !== undefined && open < index && i > index) {
        out.push({ open, text: src.slice(open, i + 1) });
      }
    }
  }
  return out.sort((a, b) => b.open - a.open);
}

/** Is this `{` a FUNCTION body — i.e. the outward walk's stopping line? A
 *  block preceded by `=>`, a parameter list, or the `function` keyword is
 *  where one declaration ends and its caller begins. */
function isFunctionBody(src: string, open: number): boolean {
  return /(?:=>|\)|\bfunction\b\s*\w*)\s*$/.test(src.slice(0, open));
}

/** The brace-matched body of a named handler declaration, or null. Shared by
 *  both key censuses so they can never disagree about which text is "the
 *  handler". */
function resolveHandlerBody(src: string, name: string): string | null {
  const decl = new RegExp(
    `\\b(?:const|let|var|function)?\\s*${name}\\s*=?\\s*(?:function\\s*)?\\(`,
  ).exec(src);
  if (!decl) return null;
  const params = balancedFrom(src, decl.index + decl[0].length - 1);
  if (!params) return null;
  const braceAt = src.indexOf("{", decl.index + decl[0].length - 1 + params.length);
  if (braceAt === -1) return null;
  return balancedFrom(src, braceAt);
}

/**
 * A GESTURE-SCOPED key handler (task 504) — the population the POSITIVE half
 * of the key-claim law asks about.
 *
 * The discovered property, and it is the whole of the leg's precision: the
 * handler's `removeEventListener("keydown"|"keyup", …)` sits in the SAME
 * region as the teardown of a pointer MOVE/RELEASE listener. That is what
 * "this key handler's lifetime IS the gesture's" means in source — it was
 * installed with the move listeners and it dies on the one end path they die
 * on, so it can only ever answer a press made DURING a held drag.
 *
 * The region is resolved by walking OUTWARD from the removal through its
 * enclosing blocks and stopping at the first FUNCTION body, so:
 *
 *   - the engine's `finally { … }` (a control-statement block whose siblings
 *     are the element-scoped pointer removals) is caught at level 1;
 *   - the controller's `removeListeners()` body, where the removals are bare
 *     single-statement `if`s, is caught at level 1;
 *   - `useMarginEdit`'s MODE-level Escape is EXCLUDED BY CONSTRUCTION rather
 *     than by allowlist: its listener is removed by a `useEffect` cleanup with
 *     no pointer teardown anywhere in that callback, and the walk stops at
 *     that callback's own body. A mode is not the innermost transient thing on
 *     screen, and claiming there would be wrong (471's own stated rule).
 *
 * Stated limit: the outward walk stops at a function boundary, so a removal
 * hidden inside a NESTED function (a helper called from the end path) is not
 * attributed to it — the same reach limit every census in this file states
 * about its own regions.
 */
export function findGestureScopedKeyHandlers(source: string): string[] {
  const src = stripComments(source);
  const names: string[] = [];
  const seen = new Set<string>();
  const reg =
    /(?:window|document)(?:\.body|\.documentElement)?\.removeEventListener\(\s*["']key(?:down|up)["']\s*,\s*(\w+)/g;
  let m: RegExpExecArray | null;
  while ((m = reg.exec(src))) {
    const name = m[1];
    if (seen.has(name)) continue;
    for (const block of enclosingBlocks(src, m.index)) {
      if (POINTER_LISTENER_TEARDOWN.test(block.text)) {
        seen.add(name);
        names.push(name);
        break;
      }
      if (isFunctionBody(src, block.open)) break;
    }
  }
  return names;
}

/**
 * ...and the ones that answer a press without CLAIMING it. Returns the
 * offending handler names so a failure says which.
 *
 * A handler that early-returns on every key it does not own still counts as
 * answering: what the rule asks is that the branch which ACTS on a press
 * claims it, and every gesture-scoped handler in either silo acts by ending
 * the gesture. `claimGestureKey` is spelled by NAME rather than by its
 * expansion, because taking it from the SSOT is the point — the hand-written
 * pair is the OTHER census's hit, one line up.
 */
export function findUnclaimedGestureKeys(source: string): string[] {
  const src = stripComments(source);
  return findGestureScopedKeyHandlers(src).filter((name) => {
    const body = resolveHandlerBody(src, name);
    // An unresolvable declaration fails CLOSED: a census whose verdict is an
    // EMPTY set must not exonerate what it could not read.
    return body === null || !/\bclaimGestureKey\s*\(/.test(body);
  });
}

/**
 * Does this source own a HELD pointer gesture (task 1167's population)? The
 * union of the two gesture censuses' own membership tests — a window-level
 * move listener torn down from a pointer release, or an element-scoped held
 * gesture — so this leg can never disagree with them about what a gesture is.
 */
export function ownsHeldPointerGesture(source: string): boolean {
  return (
    (detectWindowMoveListener(source) && detectPointerReleaseTeardown(source)) ||
    detectElementPointerGesture(source)
  );
}

/**
 * ...and does it ANSWER Escape itself? True iff it has at least one
 * gesture-scoped key handler and every such handler claims its press — the
 * task-504 population, read through the same two functions so the legs agree
 * on what "the handler" is. Stated limit: the needle is a gesture-scoped key
 * handler that claims, not the literal `"Escape"` comparison inside it — the
 * only such handlers in either silo end the gesture on Escape.
 */
export function answersEscape(source: string): boolean {
  return (
    (findGestureScopedKeyHandlers(source).length > 0 &&
      findUnclaimedGestureKeys(source).length === 0) ||
    // The DOOR shape (task 1617): `armGestureEscape` claims by construction,
    // for a gesture whose pointer listeners are element-scoped and so has no
    // window-teardown block for the inline shape to live in.
    /\barmGestureEscape\s*\(/.test(stripComments(source))
  );
}

/** The receiver + event alternation BOTH censuses key on (see the class
 *  docblock above for why each is as wide as it is). Declared once so the
 *  widened pointer-gesture census and this conjunction can never disagree
 *  about what a window-level move listener is. Stateless — no /g flag, since a
 *  shared RegExp with one would carry `lastIndex` between callers. */
const WINDOW_LEVEL_MOVE =
  /(?:window|document)(?:\.body|\.documentElement)?\.addEventListener\(\s*["'](?:pointermove|mousemove|touchmove)["']/;

export function detectWindowDragGesture(source: string): boolean {
  const src = stripComments(source);
  const windowLevelMove = WINDOW_LEVEL_MOVE.test(src);
  const dragChrome =
    /(?:body|documentElement)\.style\.cursor\s*=/.test(src) ||
    // The complete set of CSS resize cursors — `-resize\b`-anchored so a
    // token only matches as a whole cursor keyword (multi-char alternatives
    // first so backtracking never leaves e.g. `nesw` half-matched as `ne`).
    /\b(?:col|row|nesw|nwse|ne|nw|se|sw|ns|ew|n|e|s|w)-resize\b/.test(src) ||
    /\bdrag-gap(?:-v|-h)?\b|\bband-grip\b/.test(src);
  return windowLevelMove && dragChrome;
}

function walkSource(dir: string, includeEngine = false): string[] {
  // Skip test + fixture trees so the guard never scans itself, and the
  // engine directory — the one sanctioned gesture owner.
  return walkFiles(dir, { skipDirs: ["__tests__", "__fixtures__"] }).filter(
    (f) => /\.(ts|tsx)$/.test(f) && (includeEngine || !f.startsWith(ENGINE_DIR + path.sep)),
  );
}

/** Both silos, keyed repo-relative ("src/…" / "library/…").
 *
 *  `includeEngine` is OFF for every census that asks whether a gesture belongs
 *  on the engine — there, the engine is the answer, not a suspect. The
 *  POSITIVE key-claim census (task 504) turns it ON, and that is the whole
 *  reason the parameter exists: the engine is a MEMBER of that population, was
 *  the class's FIRST offender, and a leg that could not see it would have
 *  caught only the second one. */
function walkBothSilos(includeEngine = false): Array<{ rel: string; source: string }> {
  const files: Array<{ rel: string; source: string }> = [];
  for (const [prefix, root] of [
    ["src", SRC],
    ["library", LIBRARY],
  ] as const) {
    for (const f of walkSource(root, includeEngine)) {
      files.push({
        rel: `${prefix}/${path.relative(root, f).split(path.sep).join("/")}`,
        source: readFileSync(f, "utf8"),
      });
    }
  }
  return files;
}

describe("pane-drag guardrail — source allowlist (both silos)", () => {
  const files = walkBothSilos();
  const detected = files
    .filter((f) => detectWindowDragGesture(f.source))
    .map((f) => f.rel)
    .sort();

  it("flags exactly the allowlisted window-drag gestures — no unlisted new ones", () => {
    // If this fails with an EXTRA file: a new window-listener drag gesture
    // landed. If it resizes a pane/divider, it MUST move onto
    // `usePaneResizeHandle` (src/lib/pane-resize) — do not allowlist a bespoke
    // divider. If it is genuinely not a divider (float drag, selection band,
    // placement mode), verify snapshot-at-start + RAF-coalesced writes +
    // commit-once, then add it here with that justification.
    expect(detected).toEqual(Object.keys(PERMITTED_WINDOW_DRAG_GESTURES).sort());
  });

  it("keeps the allowlist free of stale entries (every listed file still exists + still matches)", () => {
    const byRel = new Map(files.map((f) => [f.rel, f.source]));
    for (const rel of Object.keys(PERMITTED_WINDOW_DRAG_GESTURES)) {
      const source = byRel.get(rel);
      expect(source, `${rel} missing from the walk`).toBeDefined();
      expect(detectWindowDragGesture(source as string)).toBe(true);
    }
  });

  it("would flag a NEW unlisted bespoke divider (naive window-listener fixture)", () => {
    // The exact pre-refactor shape (LibraryView's makeResizeHandler / the
    // deleted useDragGap): window listeners + body col-resize cursor, no
    // capture, per-move work.
    const naiveDivider = `
      function makeResizeHandler(apply) {
        return (e) => {
          document.body.style.cursor = "col-resize";
          const onMove = (ev) => apply(ev.clientX);
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        };
      }
    `;
    expect(detectWindowDragGesture(naiveDivider)).toBe(true);
    expect(
      Object.keys(PERMITTED_WINDOW_DRAG_GESTURES).some((k) =>
        naiveDivider.includes(k),
      ),
    ).toBe(false);
  });

  it("would flag a class-styled bespoke divider (the documented .drag-gap/band-grip chrome, no cursor write of its own)", () => {
    // The most natural bypass path: copy STYLE_GUIDE's visual convention
    // ("put band-grip on a .drag-gap-{h,v} element") without the engine —
    // the cursor lives in the CSS classes, so the body-cursor/resize-token
    // legs never fire; only the handle-class leg catches this.
    const classStyledDivider = `
      export function BespokeGutter({ onResize }) {
        const onPointerDown = () => {
          const onMove = (ev) => onResize(ev.clientX);
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        };
        return h("div", {
          className: "drag-gap drag-gap-v band-grip",
          onPointerDown,
        });
      }
    `;
    expect(detectWindowDragGesture(classStyledDivider)).toBe(true);
  });

  it("would flag a document.body / documentElement listener divider (task 187 hole 1)", () => {
    // `document.body.addEventListener("pointermove", …)` and
    // `document.documentElement.addEventListener(…)` are window-level in every
    // way that matters to the law — the pre-widening regex anchored the root
    // object immediately before `.addEventListener` and missed both.
    const bodyListenerDivider = `
      export function BodyGutter({ apply }) {
        const onPointerDown = () => {
          document.body.style.cursor = "col-resize";
          document.body.addEventListener("pointermove", (ev) => apply(ev.clientX));
        };
        return h("div", { onPointerDown });
      }
    `;
    const docElDivider = `
      export function DocElGutter({ apply }) {
        const onPointerDown = () => {
          document.documentElement.addEventListener("mousemove", (ev) => apply(ev.clientX));
          document.documentElement.style.cursor = "row-resize";
        };
        return h("div", { onPointerDown });
      }
    `;
    expect(detectWindowDragGesture(bodyListenerDivider)).toBe(true);
    expect(detectWindowDragGesture(docElDivider)).toBe(true);
  });

  it("would flag a touch-driven divider (task 187 hole 2)", () => {
    // A `touchmove`-only divider was undetectable pre-widening (the move
    // alternation listed only pointermove|mousemove).
    const touchDivider = `
      export function TouchGutter({ apply }) {
        const onPointerDown = () => {
          document.body.style.cursor = "col-resize";
          window.addEventListener("touchmove", (ev) => apply(ev.touches[0].clientX));
        };
        return h("div", { onPointerDown });
      }
    `;
    expect(detectWindowDragGesture(touchDivider)).toBe(true);
  });

  it("would flag a corner-resize-cursor divider (task 187 hole 3)", () => {
    // Any CSS resize cursor is drag chrome — the pre-widening set enumerated
    // only col/row/ew/ns-resize, so a divider whose cursor was a diagonal or
    // single-axis keyword (e.g. nwse-resize) carried no recognized token.
    const cornerDivider = `
      export function CornerGutter({ apply }) {
        const onPointerDown = () => {
          const onMove = (ev) => apply(ev.clientX);
          window.addEventListener("pointermove", onMove);
        };
        return h("div", { className: "grip", style: { cursor: "nwse-resize" }, onPointerDown });
      }
    `;
    expect(detectWindowDragGesture(cornerDivider)).toBe(true);
  });

  it("does not flag the engine's own shape (element-scoped listeners under capture)", () => {
    const engineShape = `
      el.setPointerCapture(e.pointerId);
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", onEnd);
      mountDragShield(axis === "x" ? "col-resize" : "row-resize");
    `;
    expect(detectWindowDragGesture(engineShape)).toBe(false);
  });

  it("does not flag a file that only MENTIONS the pattern in comments", () => {
    const commentOnly = `
      // Never window.addEventListener("pointermove", …) with a
      // document.body.style.cursor = "col-resize" write — use the engine.
      export function ok() { return 1; }
    `;
    expect(detectWindowDragGesture(commentOnly)).toBe(false);
  });
});

describe("pane-drag guardrail — retired primitives stay dead", () => {
  const files = walkBothSilos();

  it("the pre-engine gesture modules stay deleted", () => {
    // library/lib/gutter-drag.ts (the module-level park flag whose single-
    // caller end edge wedged all tab-chrome observers) and
    // src/hooks/useDragGap.ts (the editor's window-listener divider family).
    expect(existsSync(path.join(LIBRARY, "lib/gutter-drag.ts"))).toBe(false);
    expect(existsSync(path.join(SRC, "hooks/useDragGap.ts"))).toBe(false);
  });

  it("no live code references the retired gutter-drag / useDragGap modules", () => {
    for (const f of files) {
      const src = stripComments(f.source);
      expect(/\bgutter-drag\b/.test(src), `${f.rel} references gutter-drag`).toBe(
        false,
      );
      expect(/\buseDragGap\b/.test(src), `${f.rel} references useDragGap`).toBe(
        false,
      );
    }
  });

  it("no live code dispatches or listens for the retired virgil:drag-gap events", () => {
    // Replaced by the LayoutGestureBus (edge-only, engine-internal begin/end).
    for (const f of files) {
      const src = stripComments(f.source);
      expect(
        /virgil:drag-gap-(?:start|end)/.test(src),
        `${f.rel} references virgil:drag-gap-start/end`,
      ).toBe(false);
    }
  });
});

describe("pane-drag guardrail — ResizeObserver gesture census (both silos)", () => {
  const files = walkBothSilos();
  const constructsRO = (source: string) =>
    /\bnew\s+ResizeObserver\b/.test(stripComments(source));
  const detected = files
    .filter((f) => constructsRO(f.source))
    .map((f) => f.rel)
    .sort();

  it("every production ResizeObserver in either silo is on the census — no unlisted new ones", () => {
    // If this fails with an EXTRA file: a new ResizeObserver landed. First ask
    // whether layout can express the relationship (container query, constant
    // caps + stretchable middle — the FolderTabChrome pattern); if it
    // genuinely needs an RO, decide what it does during a pane drag / window
    // resize — PARK it via `parkDuringLayoutGesture` when it follows the
    // resizing content, or say LIVE and why — equality-bail its writes, and
    // add it here (+ the site comment) with that verdict.
    expect(detected).toEqual(
      Object.keys(PERMITTED_GESTURE_RESIZE_OBSERVERS).sort(),
    );
  });

  it("keeps the census free of stale entries (every listed file still exists + still constructs an RO)", () => {
    const byRel = new Map(files.map((f) => [f.rel, f.source]));
    for (const rel of Object.keys(PERMITTED_GESTURE_RESIZE_OBSERVERS)) {
      const source = byRel.get(rel);
      expect(source, `${rel} missing from the walk`).toBeDefined();
      expect(
        constructsRO(source as string),
        `${rel} no longer constructs a ResizeObserver — drop its census entry`,
      ).toBe(true);
    }
  });

  it("every entry states a verdict, and a PARKED / SUPPRESSED verdict is true of its file", () => {
    const byRel = new Map(files.map((f) => [f.rel, f.source]));
    for (const [rel, why] of Object.entries(PERMITTED_GESTURE_RESIZE_OBSERVERS)) {
      const m = /^\[cost: [^\]]+\] (PARKED|SUPPRESSED|LIVE) — \S/.exec(why);
      expect(m, `${rel}: entry must read "[cost: …] PARKED|SUPPRESSED|LIVE — why"`).not.toBeNull();
      const verdict = m![1];
      const code = stripComments(byRel.get(rel) ?? "");
      if (verdict === "PARKED") {
        expect(
          /\bparkDuringLayoutGesture\s*\(/.test(code),
          `${rel} claims PARKED but never calls parkDuringLayoutGesture`,
        ).toBe(true);
      } else if (verdict === "SUPPRESSED") {
        expect(
          /\b(isLayoutGestureActive|onLayoutGestureChange|useLayoutGestureActive)\s*\(/.test(code),
          `${rel} claims SUPPRESSED but never consults the layout-gesture bus`,
        ).toBe(true);
      }
    }
  });

  it("the census population is BOTH silos — the editor silo is not filtered out (task 837)", () => {
    // The pre-837 leg filtered to `library/` + `src/components/library/`, and
    // that filter IS the defect class: an editor RO was never asked. Pin that
    // both halves are present so a re-narrowed walk fails here.
    const keys = Object.keys(PERMITTED_GESTURE_RESIZE_OBSERVERS);
    expect(keys.some((k) => k.startsWith("library/"))).toBe(true);
    expect(
      keys.some((k) => k.startsWith("src/") && !k.startsWith("src/components/library/")),
    ).toBe(true);
    expect(keys).toContain("src/components/figure-chrome-beside.ts");
  });

  it("every declared layout-gesture probe site is WIRED — a site id with no caller is a follower that was planned and never parked", () => {
    // Task 317 declared six site ids it never wired: `figure-chrome` — which
    // then ran unparked for 80 days behind a probe registry that named it —
    // plus `panel-band-measure`, `split-with-code`, `slash-command-popup`,
    // `selection-actions-bolt` and `pending-change-pill` (the last three are
    // text-anchored overlays the law SUPPRESSES via `useLayoutGestureActive`,
    // and a probe site counts PARKS, so the ids never had a caller to find).
    // Task 837 wired the first and retired the other five. A site id earns its name by being read
    // (the registry law).
    const probe = readFileSync(path.join(SRC, "lib/layout-gesture-probe.ts"), "utf8");
    const sites = [...probe.matchAll(/export const (LAYOUT_SITE_[A-Z_]+)\s*=/g)].map((m) => m[1]);
    expect(sites.length).toBeGreaterThan(0);
    const others = files.filter((f) => f.rel !== "src/lib/layout-gesture-probe.ts");
    for (const site of sites) {
      const used = others.some((f) =>
        new RegExp(`\\b${site}\\b`).test(stripComments(f.source)),
      );
      expect(used, `${site} is declared in layout-gesture-probe.ts but no production file uses it`).toBe(true);
    }
  });
});

// ── Task 189: the engine owns the gesture, the .dragging hook and the a11y
// semantics; the CONSUMER owns the look. Both halves of that split need a
// census, because the pre-existing legs above are structurally blind to them:
// they detect a bespoke GESTURE, and a hand-rolled LOOK (or a hand-rolled
// ROLE) on a perfectly correct gesture matches none of their needles. That is
// exactly how one of ten consumers drifted onto `--accent` with JS hover and an
// inert `.dragging` class, and how four of ten grew a half-implemented ARIA
// splitter, with CI green throughout.
describe("pane-drag guardrail — engine-consumer chrome census (task 189)", () => {
  const files = walkBothSilos();
  const sites = files
    .filter((f) => detectEngineConsumer(f.source))
    .flatMap((f) =>
      engineHandleSites(f.source).map((s) => ({ ...s, rel: f.rel, key: `${f.rel}#${s.varName}` })),
    );

  it("resolves every engine handle to the element it is spread onto (the census can see)", () => {
    // Nine handles today across six files (panel-primitives, split-editor-panes,
    // split-with-code, panel-column ×2, LibraryView ×3, LeftList). Task 1178
    // removed the tenth, zen-margin: zen's page width is derived from normal
    // view's, so it has no divider of its own.
    // A REMOVAL is a review prompt, not a silent shrink — update the number and
    // say which divider went. A site whose tags are empty means the tag scanner
    // stopped matching, which would make every other leg here vacuous.
    expect(sites.length).toBeGreaterThanOrEqual(9);
    for (const s of sites) {
      expect(s.tags.length, `${s.key}: no element spreads this handle`).toBeGreaterThan(0);
    }
  });

  it("every engine handle wears the shared band-grip chrome, or is an explicitly justified exception", () => {
    // EXTRA key here = a divider that spreads the engine's props and paints its
    // own look. Put `drag-gap drag-gap-{h,v} band-grip` on the element
    // (STYLE_GUIDE "Resize gutters"); allowlist ONLY a control that genuinely
    // is not a pane gutter, and even then keep it on the family's tokens and
    // let the engine's `.dragging` class drive the active state.
    const unchromed = sites.filter((s) => !s.chromed).map((s) => s.key).sort();
    expect(unchromed).toEqual(Object.keys(PERMITTED_UNCHROMED_RESIZERS).sort());
  });

  it("keeps the unchromed allowlist free of stale entries (still a handle, still unchromed)", () => {
    const byKey = new Map(sites.map((s) => [s.key, s]));
    for (const key of Object.keys(PERMITTED_UNCHROMED_RESIZERS)) {
      const site = byKey.get(key);
      expect(site, `${key} is no longer an engine handle — drop its allowlist entry`).toBeDefined();
      expect(
        site?.chromed,
        `${key} now wears band-grip — drop its allowlist entry`,
      ).toBe(false);
    }
  });

  it("no engine handle wraps a focusable node (the premise the engine's aria-hidden rests on)", () => {
    // The engine hides EVERY handle from the a11y tree. That is honest only
    // while a handle's subtree is decorative: a focusable node inside an
    // aria-hidden subtree is reachable by Tab and invisible to AT (and a
    // console error in Chrome). Today the three widened hit-targets are bare
    // divs and SplitWithCode's sync-arrow buttons are deliberately SIBLINGS of
    // the handle — nothing in the type system or the other legs says they must
    // stay that way, so this asks.
    for (const s of sites) {
      for (const tag of s.tags) {
        const source = stripComments(
          files.find((f) => f.rel === s.rel)?.source ?? "",
        );
        const subtree = elementSubtree(source, tag);
        expect(subtree, `${s.key}: could not locate the handle element's close tag`).not.toBeNull();
        expect(
          subtree ?? "",
          `${s.key}: an aria-hidden resize handle must not contain a focusable node`,
        ).not.toMatch(/<(?:button|a|input|select|textarea)\b|\btabIndex\b/);
      }
    }
  });

  it("the one allowlisted exception still takes the divider family's tokens, not a one-off accent", () => {
    // The allowlist buys a different SHAPE, never a different palette. Read
    // from the stylesheet that paints it, since the chrome moved out of the
    // component when it stopped being hand-rolled in JS. Slice from the first
    // RULE, not the first mention: the doc comment above the rules names the
    // class too, and starting there would have read (and passed on) prose.
    const css = readFileSync(path.resolve(LIBRARY, "styles/library.css"), "utf8");
    const rules = [...css.matchAll(/^\.list-col-resizer[^{]*\{[^}]*\}/gm)].map((m) => m[0]);
    expect(rules.length, "no .list-col-resizer rule block in library.css").toBeGreaterThanOrEqual(3);
    const rule = rules.join("\n");
    // Same state→color mapping as the shared pill: the family's VISIBLE hover
    // is --drag-highlight (--edge-hover is the pill's rest color, held at
    // opacity 0), and the drag state escalates rather than recolors.
    expect(rule).toMatch(/\.list-col-resizer:hover\s*\{[^}]*var\(--drag-highlight\)/);
    expect(rule).toContain(".list-col-resizer.dragging");
    // `--edge-hover` is the pill's REST value, held at opacity 0 — never a
    // color the user sees. Hovering to it (as this rule first did) is both a
    // fork of the family's mapping and ~1.35:1 on the header surface.
    expect(rule).not.toContain("var(--edge-hover)");
    // The pre-189 look: `--accent` (#7c5e3c) driven from React mouseenter,
    // with the engine's `.dragging` class unused so hover === active drag.
    expect(rule).not.toContain("var(--accent)");
    const leftList = readFileSync(path.resolve(LIBRARY, "components/LeftList.tsx"), "utf8");
    expect(stripComments(leftList)).not.toMatch(/onMouseEnter|onMouseLeave/);
  });

  it("would flag a new hand-rolled look, and a multi-handle file cannot be exempted by a chromed sibling (fixtures)", () => {
    const handRolled = `
      export function DriftingGutter() {
        const handle = usePaneResizeHandle({ id: "x", axis: "x" });
        return <div {...handle} style={{ background: "var(--accent)" }} />;
      }
    `;
    expect(detectEngineConsumer(handRolled)).toBe(true);
    expect(engineHandleSites(handRolled)).toEqual([
      { varName: "handle", tags: expect.any(Array), chromed: false },
    ]);

    // The per-file form this replaced reported this whole file as chromed.
    const mixed = `
      const good = usePaneResizeHandle({ id: "a", axis: "x" });
      const bad = usePaneResizeHandle({ id: "b", axis: "y" });
      const el = <div className="drag-gap drag-gap-v band-grip" {...good} />;
      const el2 = <div {...bad} onPointerDown={(e) => bad.onPointerDown(e)} style={{ background: "red" }} />;
    `;
    const byVar = Object.fromEntries(engineHandleSites(mixed).map((s) => [s.varName, s.chromed]));
    expect(byVar).toEqual({ good: true, bad: false });

    // A `band-grip` that is not on the handle's own tag is not chrome.
    const queryOnly = `
      const handle = usePaneResizeHandle({ id: "c", axis: "x" });
      document.querySelector(".band-grip");
      const el = <div {...handle} />;
    `;
    expect(engineHandleSites(queryOnly)[0].chromed).toBe(false);
  });
});

describe("pane-drag guardrail — zero-move commit census (task 470)", () => {
  const files = walkBothSilos();
  const sites = files
    .filter((f) => detectEngineConsumer(f.source))
    .flatMap((f) =>
      engineCommitSites(f.source).map((c) => ({ ...c, rel: f.rel, key: `${f.rel}#${c.varName}` })),
    );

  it("resolves every engine handle's commit body (the census can see)", () => {
    // Nine handles today (task 1178 removed zen-margin's); every one declares
    // a commit (the spec requires it),
    // so a shortfall means the scanner stopped matching and every other leg
    // here went vacuous. An empty body is the same failure by another route:
    // the delimiter walk hit EOF without closing.
    expect(sites.length).toBeGreaterThanOrEqual(9);
    for (const c of sites) {
      expect(c.body.trim().length, `${c.key}: commit body did not resolve`).toBeGreaterThan(0);
    }
  });

  it("no consumer re-derives the zero-move rule inside its own commit()", () => {
    // EXTRA key here = a handle that compares the committed px against a start
    // snapshot. Delete the branch: the engine already refuses to call commit()
    // for a gesture with zero NET change and calls `restore()` instead, which
    // is byte-for-byte what all six retired copies did. Re-forking it is how
    // three Library handles came to be the only ones WITHOUT it.
    const forked = sites.filter(rederivesZeroMoveGuard).map((c) => c.key).sort();
    expect(forked).toEqual(Object.keys(PERMITTED_ZERO_MOVE_GUARDS).sort());
  });

  it("the census can actually see a re-forked guard (canary, both body shapes)", () => {
    // A leg whose verdict is an EMPTY set is worth exactly what its detector is
    // worth. Synthetic fixtures, not a live line — a canary must not stand on
    // the defect it guards (there is none left to stand on).
    const blockBodied = `
      const handle = usePaneResizeHandle({
        id: "x",
        axis: "x",
        getValue: () => rendered(),
        apply: (px) => write(px),
        commit: (px) => {
          if (px === startRef.current) { restoreFlex(); return; }
          persist(px);
        },
        restore: restoreFlex,
      });`;
    const expressionBodied = `
      const handle = usePaneResizeHandle({
        id: "y",
        axis: "y",
        getValue: () => rendered(),
        apply: (px) => write(px),
        commit: (px) => (px !== startRef.current ? persist({ h: Math.round(px) }) : undefined),
      });`;
    for (const src of [blockBodied, expressionBodied]) {
      const [site] = engineCommitSites(src);
      expect(site).toBeDefined();
      expect(rederivesZeroMoveGuard(site)).toBe(true);
    }

    // …and does NOT fire on a clean commit whose body merely CONTAINS a
    // comparison of other values, nor on one whose expression body carries
    // braces and commas (the three LibraryView commits' real shape — a
    // `[^,}]*` cut would truncate them and go blind).
    const clean = `
      const handle = usePaneResizeHandle({
        id: "z",
        axis: "x",
        getValue: () => rendered(),
        apply: (px) => write(px),
        commit: (px) => setLayout({ navWidth: Math.round(px) }),
        restore: () => resync(),
      });`;
    const [cleanSite] = engineCommitSites(clean);
    expect(cleanSite.body).toContain("Math.round(px)");
    expect(rederivesZeroMoveGuard(cleanSite)).toBe(false);

    const guardless = `
      const handle = usePaneResizeHandle({
        id: "w",
        axis: "y",
        getValue: () => 0,
        apply: (d) => write(d),
        commit: (delta) => {
          if (mode === "wide") onCommitWidths(widthsFor(delta));
          else onCommitWidths(narrowWidthsFor(delta));
        },
      });`;
    const [guardlessSite] = engineCommitSites(guardless);
    expect(rederivesZeroMoveGuard(guardlessSite)).toBe(false);
  });

  it("the three LibraryView handles commit the store UNGUARDED — the engine is the only thing standing between a click and a clamped write", () => {
    // The damage case, pinned at the source. These getValue()s return RENDERED
    // track sizes that the grid template's clamp() can render SMALLER than the
    // stored value; their commits are bare `setLayout(...)`. That is CORRECT
    // now and was the defect before — the difference is entirely the engine's
    // rule, so this leg exists to make a future "let's guard it locally again"
    // a conversation rather than a quiet re-fork, and to make sure the pair it
    // depends on (unguarded commit + a real restore) stays whole.
    const lib = sites.filter((c) => c.rel === "library/components/LibraryView.tsx");
    expect(lib.map((c) => c.varName).sort()).toEqual([
      "listResizeHandle",
      "navResizeHandle",
      "papersResizeHandle",
    ]);
    for (const c of lib) {
      expect(rederivesZeroMoveGuard(c), `${c.key} re-forked the guard`).toBe(false);
      expect(c.body, `${c.key} no longer commits the store`).toMatch(/setLayout\s*\(/);
    }
    // restore() is the other half: without it the engine's zero-move branch
    // does nothing and the imperative var keeps the clamped px it was dragged
    // to. Read off the file, since it is a sibling property of the commits.
    const source = files.find((f) => f.rel === "library/components/LibraryView.tsx")!.source;
    expect(stripComments(source).match(/\brestore\s*:/g) ?? []).toHaveLength(3);
  });
});

describe("pane-drag guardrail — divider a11y-announcement census (task 189)", () => {
  const files = walkBothSilos();

  it("no divider announces itself as an operable separator while none is operable", () => {
    // Virgil's recorded posture (STYLE_GUIDE "Resize gutters" →
    // "Accessibility posture"): dividers are pointer-only, so they say NOTHING
    // rather than claiming a splitter role they cannot honor. The engine emits
    // `aria-hidden` for all ten gutters — a consumer that adds a role back
    // overrides it and reinstates the half-pattern.
    const announced = files
      .filter((f) => detectAnnouncedDivider(f.source))
      .map((f) => f.rel)
      .sort();
    expect(announced).toEqual(Object.keys(PERMITTED_ANNOUNCED_SEPARATORS).sort());
  });

  it("no bespoke drag hit-zone carries an inert aria-label (a bare div is role=generic, which ARIA forbids naming)", () => {
    for (const f of files) {
      expect(
        findInertlyLabeledDragZones(f.source),
        `${f.rel} labels a bare drag hit-zone — the label is inert; use aria-hidden and keep the identity on its data- marker`,
      ).toEqual([]);
    }
  });

  it("the two bespoke hit-zone families are hidden rather than merely unlabeled (the census can see)", () => {
    // Anchors the leg above on the real files, so it can't pass because the
    // zones were deleted or renamed out from under it. Bounds are floors, not
    // exact counts: adding FloatingPanel's deliberately-omitted top edge is a
    // legitimate change and should not fail CI with an arithmetic message.
    for (const [rel, marker, floor] of [
      ["components/FloatingPanel.tsx", "data-resize-edge", 5],
      ["components/EditorPane.tsx", "data-margin-guide", 1],
    ] as const) {
      const source = stripComments(readFileSync(path.resolve(SRC, rel), "utf8"));
      const tags = tagsContaining(source, new RegExp(marker));
      expect(tags.length, `${rel}: no ${marker} zones found`).toBeGreaterThanOrEqual(floor);
      for (const t of tags) expect(t, `${rel}: ${marker} zone is not aria-hidden`).toMatch(/\baria-hidden\b/);
    }
  });

  it("would flag a hand-rolled announcement and an inert label, in the idioms this repo actually writes (fixtures)", () => {
    expect(detectAnnouncedDivider(`<div role="separator" {...handle} />`)).toBe(true);
    expect(detectAnnouncedDivider(`<div role={"separator"} {...handle} />`)).toBe(true);
    // The half-shape: orientation without the role. Undetectable before.
    expect(detectAnnouncedDivider(`<div aria-orientation="vertical" {...handle} />`)).toBe(true);
    // Known blind spots, pinned rather than papered over: a computed role and a
    // spread object. Both would need a parser, not a needle.
    expect(detectAnnouncedDivider(`<div role={vert ? "separator" : undefined} />`)).toBe(false);
    expect(detectAnnouncedDivider(`h("div", { role: "separator" })`)).toBe(false);

    // The arrow-handler idiom: `[^>]*` truncated the tag at `=>` and reported
    // clean. This is the exact shape of the four margin guides.
    const arrowIdiom = `<div data-resize-edge="left" onMouseDown={(e) => beginResize(e)} aria-label="Resize left edge" />`;
    expect(findInertlyLabeledDragZones(arrowIdiom)).toHaveLength(1);
    expect(/<[A-Za-z][^>]*data-resize-edge[^>]*>/.exec(arrowIdiom)?.[0]).not.toMatch(/aria-label/);

    // Recognized by cursor alone, with no data- marker at all.
    expect(
      findInertlyLabeledDragZones(
        `<div className="cursor-nwse-resize" onMouseDown={(e) => go(e)} aria-label="Resize corner" />`,
      ),
    ).toHaveLength(1);
    // Clean shapes: hidden, or an element that declares a real role/tabIndex.
    expect(findInertlyLabeledDragZones(`<div data-resize-edge="left" aria-hidden />`)).toHaveLength(0);
    expect(
      findInertlyLabeledDragZones(
        `<div data-resize-edge="left" role="slider" tabIndex={0} aria-label="Resize" />`,
      ),
    ).toHaveLength(0);
  });

  it("the shared scanner blanks comments without swallowing source (self-check)", () => {
    // The two-regex chain this file used to carry stripped block comments
    // first, so a `/*` inside a line comment opened a phantom block.
    const trap = [
      `// a line comment mentioning /* an unclosed block`,
      `const live = "band-grip";`,
      `/* a real block */`,
      `const alsoLive = "data-resize-edge";`,
    ].join("\n");
    const out = stripComments(trap);
    expect(out).toContain("band-grip");
    expect(out).toContain("data-resize-edge");
  });
});

// ── Task 333: the pointer-gesture census ─────────────────────────────────────
// The chrome census at the top of this file detects a bespoke DIVIDER. It is
// structurally blind to a bespoke gesture that paints no divider chrome —
// which is most of them — and that blindness is how four gestures shipped
// without the two invariants the law makes mandatory. These three legs ask the
// wider question and then ask the two that have teeth.
describe("pane-drag guardrail — pointer-gesture census (task 333)", () => {
  const files = walkBothSilos();
  const listeners = files.filter((f) => detectWindowMoveListener(f.source));

  it("censuses every window-level move listener in both silos — chrome or no chrome", () => {
    // EXTRA file = a new pointer gesture (or hover watcher) landed. Verify it
    // against the four obligations (docs/agents/laws/pane-drag-stability.md "Pane-drag stability":
    // coalesce / snapshot geometry at the gesture edge / commit once / the two
    // pointer invariants), then list it here with that justification. If it
    // resizes a pane it does not belong here at all — migrate it onto
    // `usePaneResizeHandle`.
    expect(listeners.map((f) => f.rel).sort()).toEqual(
      Object.keys(PERMITTED_WINDOW_POINTER_LISTENERS).sort(),
    );
  });

  it("every censused GESTURE takes its pointer invariants from the SSOT", () => {
    // The leg with teeth. A file that installs a window move listener AND
    // tears down from a pointer release owns a held gesture, so it must
    // reference `lib/pane-resize/pointer-invariants`. A hover WATCHER (no
    // release teardown) is exempt by construction, not by allowlist.
    const gestures = listeners.filter((f) =>
      detectPointerReleaseTeardown(f.source),
    );
    // Anchor: if the release-teardown needle ever stops matching, this leg
    // goes vacuously green while every gesture drifts. Ten of the eleven
    // censused files own a gesture (TextObjectGrabHandle owns one AND the lone
    // hover watcher, so it is counted here through its gesture half).
    expect(gestures.length).toBeGreaterThanOrEqual(10);
    const bare = gestures
      .filter((f) => !referencesPointerInvariants(f.source))
      .map((f) => f.rel)
      .sort();
    expect(bare).toEqual(Object.keys(PERMITTED_INVARIANT_FREE_GESTURES).sort());
  });

  it("no gesture-owning file RE-DERIVES the key claim (task 471)", () => {
    // The third invariant's census. POPULATION, stated precisely because it is
    // the load-bearing choice: every file a sibling census has already
    // identified as owning a held pointer gesture — the window-listener one
    // above, plus the element-scoped (pointer-capture / press+release-on-one-
    // tag) one below. Sweeping BOTH silos wholesale would be the wrong
    // population, not a stricter one: a menu, a dialog and a text field all
    // legitimately claim keys and have nothing to do with this rule, so the
    // set would never be empty and the leg would carry no signal at all.
    //
    // The engine directory is excluded by the walker, which is correct — it is
    // where the claim is CALLED, and its own suite pins the behaviour.
    const gestureOwners = files.filter(
      (f) => detectWindowMoveListener(f.source) || detectElementPointerGesture(f.source),
    );
    // Anchor: if both detectors stopped matching, this leg would go vacuously
    // green while every gesture drifted.
    expect(gestureOwners.length).toBeGreaterThanOrEqual(10);
    const offenders = gestureOwners
      .map((f) => ({ rel: f.rel, hits: findRederivedKeyClaims(f.source) }))
      .filter((f) => f.hits.length > 0);
    expect(
      Object.fromEntries(offenders.map((o) => [o.rel, o.hits])),
      "import claimGestureKey from @/lib/pane-resize/pointer-invariants instead — its docblock carries the rationale AND the stated limit",
    ).toEqual(
      Object.fromEntries(
        Object.keys(PERMITTED_REDERIVED_KEY_CLAIMS).map((k) => [k, expect.any(Array)]),
      ),
    );
  });

  it("the key-claim census can see a hand-written claim, and lets a lone preventDefault through (fixtures)", () => {
    // A leg whose verdict is an EMPTY set is worth what its detector is worth.
    const handWritten = `
      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key !== "Escape") return;
        ev.preventDefault();
        ev.stopPropagation();
        finish("cancel");
      };
      window.addEventListener("keydown", onKeyDown, true);`;
    expect(findRederivedKeyClaims(handWritten)).toHaveLength(1);

    // `useMarginEdit`'s own MODE-level Escape: a lone preventDefault, and not
    // a gesture handler at all. It must NOT be indicted — a mode is not the
    // innermost transient thing on screen, and claiming there would be wrong.
    const lonePreventDefault = `
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      };
      window.addEventListener("keydown", onKey);`;
    expect(findRederivedKeyClaims(lonePreventDefault)).toEqual([]);

    // And a file with the pair but NO key handler at all (a pointer handler
    // stopping a click) is a different question and is not this one.
    const pointerPair = `
      const onMouseDown = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
      };`;
    expect(findRederivedKeyClaims(pointerPair)).toEqual([]);

    // Nor is a POINTER handler's pair that merely SITS in a file which also
    // registers a key listener elsewhere — the shape that made the first cut
    // of this needle indict four real gesture files.
    const pointerPairInAKeyFile = `
      const onDragStart = (e: DragEvent) => { e.stopPropagation(); e.preventDefault(); };
      const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Enter") activate(); };
      window.addEventListener("keydown", onKeyDown);`;
    expect(findRederivedKeyClaims(pointerPairInAKeyFile)).toEqual([]);

    // Nor is a COMPONENT key handler on a leaf control — the shape that made
    // the SECOND cut indict `Marginalia` and `panel-primitives`. A button that
    // owns its own Delete/Backspace is answering for itself, not standing in
    // front of every other Escape owner in the app; that question lives in
    // `card-delete-key-door.test.ts`.
    const componentKeyHandler = `
      <button
        onKeyDown={(e) => {
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            e.stopPropagation();
            onDelete();
          }
        }}
      />`;
    expect(findRederivedKeyClaims(componentKeyHandler)).toEqual([]);
  });

  it("every GESTURE-SCOPED key handler CLAIMS its press (task 504)", () => {
    // The POSITIVE half, and the leg that would have caught BOTH members of
    // this class. The census one leg up asks whether a gesture that claims
    // spells the claim by hand; it is structurally blind to a gesture that
    // claims NOTHING — which is what shipped in the engine until task 471 and
    // in the drop-mode controller until task 504, both of them reading as
    // ordinary code and spelling no banned form.
    //
    // POPULATION includes the ENGINE, unlike every other census in this file.
    // There the engine is the answer and is rightly excluded; here it is a
    // MEMBER — the class's first offender — and a leg that could not see it
    // would only ever have caught the second one.
    const files504 = walkBothSilos(true);
    const scoped = files504
      .map((f) => ({ rel: f.rel, names: findGestureScopedKeyHandlers(f.source) }))
      .filter((f) => f.names.length > 0);
    // Anchor: the population is small BY CONSTRUCTION (a key handler whose
    // lifetime is a pointer gesture's is a rare shape), so a detector that
    // stopped matching would leave this leg vacuously green rather than
    // obviously broken. Both known members must always be in it.
    expect(scoped.map((f) => f.rel).sort()).toEqual([
      // Task 1617 — the float move/resize claims the Escape that abandons it.
      "src/components/FloatingPanel.tsx",
      "src/components/drop-mode/controller.ts",
      // Task 1192 — the pending drop press claims Escape before it is a drag.
      "src/components/drop-mode/pending-session.ts",
      "src/lib/pane-resize/use-pane-resize-handle.ts",
      // Task 1167 — the bespoke gesture that lacked the engine's third invariant.
      "src/panels/Outline/focus-band-drag.ts",
      // Task 1444 — the grab handle's press claims the Escape that cancels it.
      "src/text-objects/TextObjectGrabHandle.tsx",
    ]);
    const unclaimed = files504
      .map((f) => ({ rel: f.rel, names: findUnclaimedGestureKeys(f.source) }))
      .filter((f) => f.names.length > 0);
    expect(
      Object.fromEntries(unclaimed.map((o) => [o.rel, o.names])),
      "a live pointer gesture is the INNERMOST transient thing on screen — one press ends exactly one thing. Call claimGestureKey(e) from @/lib/pane-resize/pointer-invariants, and register/remove the listener at window CAPTURE (a bubble-phase claim reaches nothing: document-capture owners have already run, and a same-target bubble listener registered first is unreachable by stopPropagation)",
    ).toEqual(
      Object.fromEntries(
        Object.keys(PERMITTED_UNCLAIMED_GESTURE_KEYS).map((k) => [k, expect.any(Array)]),
      ),
    );
  });

  it("the gesture-scope census separates a gesture handler from a MODE handler (fixtures)", () => {
    // A leg whose verdict is an EMPTY set is worth what its detector is worth
    // — and this one's precision is entirely in WHICH handlers it collects.

    // The shipped controller shape: the keydown dies on the same end path the
    // move/up listeners die on, and the removals are bare single-statement
    // `if`s, so the region is the enclosing function body.
    const gestureShape = `
      function removeListeners() {
        if (onMove) window.removeEventListener("mousemove", onMove);
        if (onUp) window.removeEventListener("mouseup", onUp);
        if (onKey) window.removeEventListener("keydown", onKey, true);
      }
      onKey = (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        cancelDropSession();
      };`;
    expect(findGestureScopedKeyHandlers(gestureShape)).toEqual(["onKey"]);
    expect(findUnclaimedGestureKeys(gestureShape)).toEqual(["onKey"]);

    // ...and the same shape once it claims.
    const claimed = gestureShape.replace(
      "cancelDropSession();",
      "claimGestureKey(e);\n        cancelDropSession();",
    );
    expect(findGestureScopedKeyHandlers(claimed)).toEqual(["onKey"]);
    expect(findUnclaimedGestureKeys(claimed)).toEqual([]);

    // The engine shape: the removals share a `finally` block, which is a
    // control-statement block rather than a function body — so the outward
    // walk must find them at level 1.
    const finallyShape = `
      const finish = (mode: string) => {
        try { commit(); } finally {
          el.removeEventListener("pointermove", onMove);
          window.removeEventListener("keydown", onKeyDown, true);
        }
      };
      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key !== "Escape") return;
        claimGestureKey(ev);
        finish("cancel");
      };`;
    expect(findGestureScopedKeyHandlers(finallyShape)).toEqual(["onKeyDown"]);
    expect(findUnclaimedGestureKeys(finallyShape)).toEqual([]);

    // ...and the PRE-471 engine, which is what this leg exists to have caught:
    // the same gesture-scoped handler, answering the press and claiming
    // nothing. It spells no banned form, so the negative census one leg up
    // reads it as clean.
    const pre471 = finallyShape.replace("claimGestureKey(ev);\n", "");
    expect(findRederivedKeyClaims(pre471)).toEqual([]);
    expect(findUnclaimedGestureKeys(pre471)).toEqual(["onKeyDown"]);

    // `useMarginEdit`'s MODE-level Escape — the exclusion that has to hold BY
    // CONSTRUCTION, since a mode is deliberately not a claimant (471). Its
    // cleanup carries no pointer teardown, and the outward walk stops at the
    // effect callback's own body rather than escaping into a component that
    // may well own a drag elsewhere.
    const modeShape = `
      useEffect(() => {
        if (!marginEditMode) return;
        const onKey = (e: KeyboardEvent) => {
          if (e.key === "Escape") { e.preventDefault(); cancel(); }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
      }, [marginEditMode, cancel]);
      const onPointerDown = () => {
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };`;
    expect(findGestureScopedKeyHandlers(modeShape)).toEqual([]);

    // A handler the census cannot READ fails CLOSED — a census whose verdict
    // is an empty set must never exonerate what it could not resolve. That
    // covers a member-expression registration too (read as its object name,
    // which resolves to no handler declaration and is therefore reported):
    const memberExpression = `
      function removeListeners() {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("keydown", handlers.onKeyDown, true);
      }`;
    expect(findUnclaimedGestureKeys(memberExpression)).toEqual(["handlers"]);
    const unresolvableNamed = `
      function removeListeners() {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("keydown", mystery, true);
      }`;
    expect(findUnclaimedGestureKeys(unresolvableNamed)).toEqual(["mystery"]);
  });

  it("no production file RE-DERIVES an invariant the SSOT publishes", () => {
    // The other leg with teeth, and the one the census above cannot reach: a
    // gesture can reference the SSOT for its start gate and still hand-write
    // its release bail (or vice versa) — which is precisely how `useMarginEdit`
    // sat correct-but-forked, restating the engine's reasoning verbatim in its
    // own comments. Swept over BOTH silos, not just the censused files: a
    // `button !== 0` gate on a click handler is the same re-derivation, and it
    // is where the next gesture's start gate gets copied from.
    const offenders = files
      .map((f) => ({ rel: f.rel, hits: findRederivedInvariants(f.source) }))
      .filter((f) => f.hits.length > 0);
    expect(
      Object.fromEntries(offenders.map((o) => [o.rel, o.hits])),
      "import isPrimaryDragStart / isMissedRelease from @/lib/pane-resize/pointer-invariants instead",
    ).toEqual(
      Object.fromEntries(
        Object.keys(PERMITTED_REDERIVED_INVARIANTS).map((k) => [k, expect.any(Array)]),
      ),
    );
  });

  it("would flag the four pre-333 shapes, and lets a hover watcher through (fixtures)", () => {
    // (a) A chrome-less gesture: the scrollbar thumb verbatim. The chrome
    //     census returns FALSE for it — that is the blind spot, pinned.
    const chromelessThumb = `
      const onThumbMouseDown = (e) => {
        const onMove = (mv) => { row.scrollTop = startScroll + (mv.clientY - startY) * ratio; };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      };
    `;
    expect(detectWindowDragGesture(chromelessThumb)).toBe(false);
    expect(detectWindowMoveListener(chromelessThumb)).toBe(true);
    expect(detectPointerReleaseTeardown(chromelessThumb)).toBe(true);
    expect(referencesPointerInvariants(chromelessThumb)).toBe(false);

    // (b) A hold-threshold detector: a gesture until it hands off, and the
    //     shape that pops a card out on a stray move after a swallowed
    //     mouseup. Same three answers as (a) — it is the same category.
    const thresholdDetector = `
      const onMove = (ev) => {
        if (triggered) return;
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        if (dx * dx + dy * dy < THRESHOLD * THRESHOLD) return;
        triggered = true;
        popOut();
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    `;
    expect(detectWindowMoveListener(thresholdDetector)).toBe(true);
    expect(detectPointerReleaseTeardown(thresholdDetector)).toBe(true);

    // (c) Both re-derivation spellings, including the subtly-wrong
    //     `buttons === 0` the SSOT's docblock exists to warn about.
    expect(findRederivedInvariants(`if (e.button !== 0) return;`)).toEqual(["button !== 0"]);
    expect(findRederivedInvariants(`if ((mv.buttons & 1) === 0) onUp();`)).toEqual(["buttons & 1"]);
    expect(findRederivedInvariants(`if (e.buttons === 0) end();`)).toEqual(["buttons === 0"]);
    // A file that IMPORTS them re-derives nothing.
    expect(
      findRederivedInvariants(
        `import { isMissedRelease } from "@/lib/pane-resize/pointer-invariants";
         if (isMissedRelease(mv)) return;`,
      ),
    ).toEqual([]);
    // Prose naming the banned form is not a re-derivation (comments stripped).
    expect(findRederivedInvariants(`// never write button !== 0 by hand`)).toEqual([]);

    // (d) A permanent hover tracker: censused as a listener, exempt from the
    //     invariants leg because it has no release to miss.
    const hoverWatcher = `
      document.addEventListener("mousemove", onMouseMove);
      return () => document.removeEventListener("mousemove", onMouseMove);
    `;
    expect(detectWindowMoveListener(hoverWatcher)).toBe(true);
    expect(detectPointerReleaseTeardown(hoverWatcher)).toBe(false);
  });
});

describe("pane-drag guardrail — Escape-answer census (task 1167)", () => {
  const files = walkBothSilos();
  const gestures = files.filter((f) => ownsHeldPointerGesture(f.source));

  it("every held pointer gesture answers Escape, or says why it has none", () => {
    // Anchor: a detector that stopped matching would leave this leg
    // vacuously green. Twelve gesture files today (both pointer censuses).
    expect(gestures.length).toBeGreaterThanOrEqual(12);
    const escapeless = gestures
      .filter((f) => !answersEscape(f.source))
      .map((f) => f.rel)
      .sort();
    expect(
      escapeless,
      "a held gesture with no Escape cancel. Wire one (window CAPTURE keydown → claimGestureKey(e) → the one end path's NON-committing branch; see src/panels/Outline/focus-band-drag.ts), or list the file in PERMITTED_ESCAPELESS_GESTURES under the verdict tag that is TRUE of it",
    ).toEqual(Object.keys(PERMITTED_ESCAPELESS_GESTURES).sort());
  });

  it("the known Escape answerers are in the population (the census can see)", () => {
    const answering = gestures.filter((f) => answersEscape(f.source)).map((f) => f.rel).sort();
    expect(answering).toEqual([
      // Task 1617 — the float move/resize (inline) and the strip-icon
      // reorder (the `armGestureEscape` door).
      "src/components/FloatingPanel.tsx",
      "src/components/drop-mode/controller.ts",
      "src/components/drop-mode/pending-session.ts",
      "src/components/editor-layout/drag-drop.tsx",
      "src/panels/Outline/focus-band-drag.ts",
      // Task 1444 — the grab handle's pre-threshold press cancels on Escape.
      "src/text-objects/TextObjectGrabHandle.tsx",
    ]);
  });

  it("every exemption opens with ONE Escape verdict tag", () => {
    const untagged = Object.entries(PERMITTED_ESCAPELESS_GESTURES)
      .filter(([, why]) => !ESCAPE_VERDICT_TAG.test(why))
      .map(([rel]) => rel);
    expect(untagged).toEqual([]);
  });

  it("would flag a gesture with no key handler, and passes one that claims its Escape (fixtures)", () => {
    const bare = `
      const onMove = (e) => { if (isMissedRelease(e)) end(); };
      const onUp = () => end();
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
      function end() {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
      }
    `;
    expect(ownsHeldPointerGesture(bare)).toBe(true);
    expect(answersEscape(bare)).toBe(false);

    const answered = `
      const onMove = (e) => { if (isMissedRelease(e)) end(); };
      const onUp = () => end();
      const onKey = (e) => { if (e.key !== "Escape") return; claimGestureKey(e); end(); };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
      window.addEventListener("keydown", onKey, true);
      function end() {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        window.removeEventListener("keydown", onKey, true);
      }
    `;
    expect(answersEscape(answered)).toBe(true);

    // An UNCLAIMED Escape is not an answer — the 504 leg's failure, seen from here.
    expect(answersEscape(answered.replace("claimGestureKey(e); ", ""))).toBe(false);
  });
});

describe("pane-drag guardrail — element-scoped pointer-gesture census (task 439)", () => {
  const files = walkBothSilos();
  const gestures = files.filter((f) => detectElementPointerGesture(f.source));

  it("censuses every element-scoped HELD gesture in both silos", () => {
    // EXTRA file = a gesture written with pointer capture or a press+hold
    // handler pair landed. Verify it against the four obligations (docs/agents/laws/pane-drag-stability.md
    // "Pane-drag stability") and list it above with that justification. If it
    // resizes a pane it does not belong here at all — migrate it onto
    // `usePaneResizeHandle`, which is the one sanctioned owner and is excluded
    // from this walk by directory.
    expect(gestures.map((f) => f.rel).sort()).toEqual(
      Object.keys(PERMITTED_ELEMENT_POINTER_GESTURES).sort(),
    );
  });

  it("every element-scoped gesture takes its pointer invariants from the SSOT", () => {
    // The leg with teeth, and the same claim the window census's invariants
    // leg makes — so it shares that list, which is EMPTY and stays that way.
    // Unlike the window census there is no hover-WATCHER exemption to carve
    // out: a permanent hover tracker takes no pointer capture and pairs no
    // press handler with a release, so it is outside this population by
    // construction rather than by a second predicate.
    expect(gestures.length).toBeGreaterThanOrEqual(1);
    const bare = gestures
      .filter((f) => !referencesPointerInvariants(f.source))
      .map((f) => f.rel)
      .sort();
    expect(bare).toEqual(Object.keys(PERMITTED_INVARIANT_FREE_GESTURES).sort());
  });

  it("would flag the pre-439 StripButton, and lets a lone press handler through (fixtures)", () => {
    // (a) The pre-439 shape verbatim: React handlers + pointer capture, no
    //     window listener anywhere. Both legs above return FALSE for it — that
    //     is the blind spot, pinned.
    const preFix = `
      const onPointerDown = (e) => { pointerStart.current = { x: e.clientX, y: e.clientY }; };
      const onPointerMove = (e) => {
        if (!pointerStart.current) return;
        btnRef.current?.setPointerCapture(e.pointerId);
      };
      return (
        <button
          ref={btnRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
      );
    `;
    expect(detectWindowMoveListener(preFix)).toBe(false);
    expect(detectWindowDragGesture(preFix)).toBe(false);
    expect(detectElementPointerGesture(preFix)).toBe(true);
    expect(referencesPointerInvariants(preFix)).toBe(false);
    // Both spellings fire independently, so dropping either one still flags it.
    expect(findElementPointerGestures(preFix)).toEqual(
      expect.arrayContaining(["setPointerCapture(", "<button"]),
    );

    // (b) The inline-arrow idiom this repo actually writes — the tag scanner
    //     must read to the tag's REAL end, not to the first `>` inside the
    //     arrow body, or the conjunction is invisible.
    const inlineArrows = `
      <div
        onPointerDown={(e) => begin(e)}
        onPointerUp={(e) => (e.clientY > 0 ? end(e) : null)}
      />
    `;
    expect(detectElementPointerGesture(inlineArrows)).toBe(true);

    // (c) A lone press handler is a CLICK, not a held gesture.
    expect(detectElementPointerGesture(`<button onPointerDown={toggle} />`)).toBe(false);
    // …and two unrelated elements each carrying one half are not a gesture
    //    either — this population is per ELEMENT.
    expect(
      detectElementPointerGesture(
        `<div onPointerDown={a} /><span onPointerUp={b} />`,
      ),
    ).toBe(false);

    // (d) Prose naming the shape is not the shape (comments stripped).
    expect(
      detectElementPointerGesture(
        `// never call setPointerCapture( without the invariants`,
      ),
    ).toBe(false);
  });
});

// ── Task 334: the cost-class tag leg ─────────────────────────────────────────
// The sibling `keystroke-subscriber-guardrail` has enforced this on its own
// allowlists since Wave-4 P6. See the registry above for why the membership
// half is discovered from source rather than listed.
describe("pane-drag guardrail — start-gate SCOPE (task 472)", () => {
  // The bus has two kinds of reader and they want OPPOSITE scopes.
  //
  //   A FOLLOWER (park / suppress — the geometry observers, the text-anchored
  //   overlays, PaneFreeze) asks a KIND-BLIND question: a gesture of ANY kind
  //   can move content under it, so `isLayoutGestureActive()` is right there,
  //   and most of the app's readers are followers.
  //
  //   An OWNER asks a mutual-EXCLUSION question, and its scope is exactly the
  //   kinds that contend for the singletons a second gesture would clobber.
  //   The engine is the only owner in the repo, its singletons are the drag
  //   shield plus the saved body cursor/user-select, and both are pane-only —
  //   so its scope is `["pane"]`.
  //
  // Reading the follower's predicate at the owner's gate is what task 472
  // fixed: a divider press inside the window publisher's 150 ms trailing-idle
  // tail was silently swallowed (grab a divider straight after dragging the OS
  // window edge and the first press did nothing), and one wedged drop-mode
  // session would have disabled every divider in the app until a reload.
  //
  // POPULATION, stated because it is the load-bearing choice: the ENGINE FILE,
  // not a two-silo sweep. The engine is the only exclusion gate that exists —
  // no bespoke gesture reads the bus to decide whether it may START — and a
  // wholesale sweep would be the WRONG population rather than a stricter one:
  // the bare `if (isLayoutGestureActive()) return;` form is also how a
  // follower suppresses, and five production files legitimately spell it, so
  // the set would never be empty and the leg would carry no signal at all.
  // The walker excludes `ENGINE_DIR` by directory, so this reads the file.
  const engineRel = "src/lib/pane-resize/use-pane-resize-handle.ts";
  const engine = readFileSync(path.resolve(ENGINE_DIR, "use-pane-resize-handle.ts"), "utf8");
  const engineCode = stripComments(engine);

  it("the engine's start gate reads a KIND-SCOPED predicate, and the file never spells the kind-blind one", () => {
    expect(engineCode, `${engineRel}: the start gate must name its kinds`).toMatch(
      /if\s*\(\s*hasActiveLayoutGesture\(\s*EXCLUSION_KINDS\s*\)\s*\)\s*return;/,
    );
    // Not merely "the scoped call exists somewhere" — the blind one must be
    // GONE, or a later edit can put it back beside the scoped call and every
    // other leg here stays green.
    expect(engineCode).not.toMatch(/\bisLayoutGestureActive\b/);
  });

  it("the exclusion set is `pane` only — a window reflow and a content drag move no divider and mount no shield", () => {
    const decl = /const\s+EXCLUSION_KINDS\s*:\s*readonly\s+LayoutGestureKind\[\]\s*=\s*\[([^\]]*)\];/.exec(
      engineCode,
    );
    expect(decl, `${engineRel}: EXCLUSION_KINDS did not resolve`).not.toBeNull();
    const kinds = decl![1]
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    // `["pane", "window"]` is the sanctioned fallback if a reviewer decides a
    // divider drag DURING a live OS reflow is worth refusing — it still closes
    // the unbounded half (a wedged content gesture locking out every divider).
    // `content` never belongs here: that is the failure mode, not a guard.
    expect(kinds).not.toContain("content");
    expect(kinds).toContain("pane");
  });

  it("the rationale lives at the constant, not at the call site (so the next reader cannot 'fix' the scope back)", () => {
    // The gate is one line and its reason is four paragraphs; a scope with no
    // stated WHY is exactly how the pre-472 comment came to say PANE while the
    // predicate said ANY. Pin that the rationale names the singletons it turns
    // on — the drag shield — and the two consequences it retired.
    const idx = engine.indexOf("const EXCLUSION_KINDS");
    expect(idx).toBeGreaterThan(0);
    const rationale = engine.slice(Math.max(0, idx - 2200), idx);
    expect(rationale).toMatch(/drag-shield|drag shield/);
    expect(rationale).toMatch(/RESIZE_IDLE_MS|150\s*ms/);
    expect(rationale).toMatch(/SET channel/); // why this is not the edge-listener rule
  });

  it("the census can actually see a kind-blind gate, and lets a follower's suppress through (fixtures)", () => {
    // A leg whose verdict is a NEGATIVE match is worth exactly what its needle
    // is worth. Synthetic fixtures, not a live line — a canary must not stand
    // on the defect it guards (there is none left to stand on).
    const preFix = stripComments(`
      // One pane gesture app-wide at a time.
      if (isLayoutGestureActive()) return;
    `);
    expect(preFix).toMatch(/\bisLayoutGestureActive\b/);
    expect(preFix).not.toMatch(
      /if\s*\(\s*hasActiveLayoutGesture\(\s*EXCLUSION_KINDS\s*\)\s*\)\s*return;/,
    );

    // …and the shape this leg must NOT indict: a FOLLOWER suppressing on any
    // layout gesture. It lives outside the engine file, so the population above
    // never sees it — pinned here so the reason is written down rather than
    // rediscovered as a false positive.
    const follower = stripComments(`
      const reposition = () => {
        if (isLayoutGestureActive()) return; // text-anchored overlay: hide, don't chase
        place();
      };
    `);
    expect(follower).toMatch(/\bisLayoutGestureActive\b/);
  });
});

describe("pane-drag guardrail — cost-class tags (task 334)", () => {
  const ownSource = readFileSync(fileURLToPath(import.meta.url), "utf8");

  it("every justification in every COST allowlist begins with a [cost: …] tag", () => {
    for (const [name, entry] of Object.entries(ALLOWLISTS)) {
      if (!entry.cost) continue;
      for (const [key, justification] of Object.entries(entry.list)) {
        expect(
          /^\[cost: [^\]]+\]/.test(justification),
          `${name}["${key}"] justification must start with a [cost: …] tag naming the per-EVENT cost and, where the site coalesces, what one FRAME writes — "RAF-coalesced" alone does not qualify, the same rule keystroke-subscriber-guardrail applies to its own lists`,
        ).toBe(true);
      }
    }
  });

  it("a non-cost allowlist states WHY it answers a different question", () => {
    // The escape hatch is a decision someone makes on purpose, not a silent
    // omission: `cost: false` with no reason would let a real per-event
    // census walk out of the tag rule by relabelling itself.
    for (const [name, entry] of Object.entries(ALLOWLISTS)) {
      if (entry.cost) continue;
      expect(entry.why.length, `${name} must say why it is not a cost list`).toBeGreaterThan(20);
    }
  });

  it("the registry names EVERY allowlist declared in this file (discovered, not hand-listed)", () => {
    // A hand list inside the guard that outlaws hand lists is the task-260
    // defect one level up. Read our own source: any
    // `const PERMITTED_*: Record<string, string>` must be registered above,
    // so a sixth allowlist cannot land untagged and unnoticed.
    const declared = [
      ...stripComments(ownSource).matchAll(
        /\bconst\s+(PERMITTED_\w+)\s*:\s*Record<\s*string\s*,\s*string\s*>/g,
      ),
    ].map((m) => m[1]);
    expect(declared.length, "the declaration scan found nothing — it has stopped matching").toBeGreaterThanOrEqual(5);
    expect([...new Set(declared)].sort()).toEqual(Object.keys(ALLOWLISTS).sort());
  });

  it("would flag an untagged entry and a mechanism-only tag (fixtures)", () => {
    // The pre-334 shape: a justification that describes the mechanism and
    // never the cost.
    const untagged =
      "Drop-a-card placement mode — not a resize gesture: crosshair body cursor on mode edges, commits once on click.";
    expect(/^\[cost: [^\]]+\]/.test(untagged)).toBe(false);
    // An EMPTY tag is not a tag.
    expect(/^\[cost: [^\]]+\]/.test("[cost: ] whatever")).toBe(false);
    // A well-formed one passes.
    expect(
      /^\[cost: [^\]]+\]/.test(
        "[cost: per move = one compare; per FRAME = one equality-bailed write] …",
      ),
    ).toBe(true);
  });
});
