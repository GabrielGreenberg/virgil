# Virgil Style Guide

> **This file is the style spec — the only one.** `AGENTS.md` routes every
> agent here, and where this guide and the code disagree, the reconciliation
> happens *in this file*, never in a second document.
>
> `docs/virgil-design-system/` is the frozen **April-2026 migration record**
> that produced much of what is written here. It is history, not spec: its
> numbers were true then and several are wrong now. Every file in it carries a
> banner saying so, and CI keeps it that way
> ([spec-authority-guardrail.test.ts](__tests__/spec-authority-guardrail.test.ts)).

## Visual identity

Virgil is a writing tool that reads like paper. The canvas is one warm
sand (`--background: #ede3de`), and the Library stands on that same ground.
The Virgil bar is a paler step of it (`--topbar-bg: #f6f1ed`) with a fine line
under it, so the bar reads as the one layer that belongs to the whole app and
everything below it belongs to the page. The text is set in a serif
(`--font-serif`); the chrome around it is sans (`--font-sans`); the accent is
azure, the one cool colour against the sand (`--control-selected: #167bb6` for
fills and on-states, `--accent: #12669a` where it has to read as text), and the
labels in the page's left margin take a subdued blue of the same hue
(`--heading-annotation-color: #3c6b86`). Pods sit on the canvas
as raised paper surfaces with a subtle shadow.

When in doubt, ask: *would this look right printed?* If the answer is
no, it's not Virgil.

## Three layers

Every visual decision lives in exactly one place.

```
Consumers (panels, modals, editor)
   │ never hard-code colors
Primitives (PanelCard, Button, IconBtn, …)
   │ read theme + token
Tokens (globals.css :root)
   │ single source of truth
```

A consumer that reaches around a primitive to set a color is a bug.
The fix is to extend the primitive.

## Tokens

All colors, sizes, and shadows live in `src/app/globals.css` under
`:root`. Use Tailwind utilities (`bg-surface`, `text-ink-muted`,
`border-edge-subtle`) or `var(--token)` in inline `style`. Never use a
hex literal in `*.tsx`.

That ban covers the value, not the spelling: `rgba(59, 130, 246, 0.45)` is
`#3b82f6` written in decimal, so it evades a naive `#`-grep while being the same
violation. For an alpha variant of a token, reach for
`color-mix(in oklab, var(--token) 45%, transparent)` — mixing with `transparent`
is premultiplied, so it is exactly the live token at that alpha, and it keeps
tracking the token when the value changes. Never re-spell a channel triple.

CI, and the honest limit of it: `panel-chrome-palette-guardrail.test.ts` censuses
BOTH spellings, over two populations. The raw VALUE (hex, `rgb()`, `hsl()`,
chromatic CSS keyword in a CSS-value position) is censused in **every production
`.ts`/`.tsx` under `src/`** (task 1412); its allowlist holds only the declared
colour TABLES (panel-theme presets, collab presence, the selection menu's text
colours, the hue wheel), the ruled keeps a non-CSS consumer needs as a concrete
value (`PENDING_AI_TINT`, the typography pref default, the web manifest) and
the AI window's status chips awaiting a `--status-*` family. The Tailwind palette UTILITY is still censused only over `src/panels/**`
plus the two shared panel/field primitives — chrome utilities elsewhere under
`src/components/**` (the Library's deliberate multi-hue chips) are **not**;
widening that leg is a separate decision with its own draining cost. Both
allowlists may only SHRINK. Neither leg reads CSS files or judges achromatic
values (`#fff`, `rgba(0,0,0,α)`), and a `var(--token, #fallback)` read passes.
`check:radius` still covers radii only.

### The destructive / alarm family

Four rungs, and the choice between them is about EMPHASIS, not about which
surface you happen to be on — the pre-2026-08 state was one family per surface,
which is how the same role reached six hexes:

| Token | Value | Role |
|---|---|---|
| `--danger` | `#ef4444` | destructive action text and icon-button ink in panel/card chrome (`text-danger`, `.iconbtn-danger`) |
| `--danger-soft` | `var(--footnote-50)` | the wash behind it (`bg-danger-soft`) |
| `--danger-muted` | `var(--footnote-500)` | conflict / warning ink and delete-hover FILL — the label-lozenge register |
| `--danger-strong` | `#b8261a` | the strongest rung: error TEXT and destructive button hover ink/border |

Two rules the family carries:

- **Error TEXT takes `--danger-strong`, never `--danger`** — a rule about
  contrast, not taste: `#ef4444` measures 3.25:1 on `--code-bg` and 3.76:1 on
  white, under AA for body text, where `--danger-strong` measures 5.45:1 and
  6.31:1. `--danger` remains right for an ICON, a border, or a menu row, none of
  which carries the text contrast obligation.

  The rule has a ROLE to reach for (task 867), so no author has to remember
  it: **`text-error`** (the utility, `--color-error` → `--danger-strong`),
  **`ERROR_INK`** (`src/lib/error-ink.ts`, for an inline `style={{ color }}`
  — KaTeX's `errorColor` is `KATEX_ERROR_COLOR = ERROR_INK`), and
  **`<InlineError>`** (`src/components/InlineError.tsx`: `role="alert"` + the
  ink; `boxed` adds the `--danger-soft` wash with a 30% `--danger` edge, the
  banner dialogs and cards draw). Every error string reads it — the dialogs,
  the bug-report notice, bib cards and the bib modal, the system dialog's
  `danger` message, an invalid field's ink, the compile-log status, the error
  card's severity word, the skill-sync and library permission alerts. What stays
  on `--danger` is non-text: the error badge ICON, a dismiss icon, a destructive
  button or menu row. A toast takes neither: it is a sentence and a way forward,
  in ink, with a heading in words (`notificationTitle`), and severity sets only
  how long it stays. Four show at once; the rest wait.
  `destructive-red-tokens.test.ts` ("error text reads the error role") pins
  those survivors as exact file sets, so the set only shrinks, and fails any
  `role="alert"` line that paints `--danger`.
- **RED means an action would destroy content WITHOUT a net** (task 364). A
  state that is merely *unexpected* — an external writer changed the file, a
  sync service touched it while you were typing — is a firm-but-calm WARNING and
  takes the warm family one step up from the informational tier
  (`--amber-100` ground / `--amber-500` edge and icon, against the informational
  tier's `--amber-50` / `--amber-200`), never the alarm ramp. The rule is a
  claim about the AFFORDANCE rather than about severity: the external-change
  badge's conflict tier dropped its red the moment both of its doors archived
  both versions into `virgil/.history/` first, because at that point neither
  door can lose anything and a red pill would be telling the user something
  untrue. A user alone at the keyboard reads red on an ordinary event as
  corruption, which is worse than not warning at all — and if that leaves you
  with nothing red on a genuinely destructive path, the answer is usually a net,
  not a redder pill.

- **…and "a net" can be a PROOF rather than an archive** (task 411). The
  sync-conflict badge's cleanup deletes files with no `virgil/.history/` copy
  behind it, and that is not an exception to the rule above: the set is
  restricted to what the app's own declarations PROVE carries nothing (a fork of
  a VIEW-tier sidecar, browser `.crswap` debris), so there is no content to
  destroy. An archive there would be worse than useless — a `.history/` slot is
  itself sync traffic in the folder whose whole problem is sync traffic, so it
  would keep the file count while claiming to reduce it. What the user gets
  instead is the check they can actually make: the confirm NAMES every file
  before it deletes, and names how many it is deliberately leaving alone. The
  PILL wears the `info` tone, the informational amber (it is a notice about the
  folder, never an alarm about the document); the CONFIRM's
  primary action is `tone="danger"`, because the delete itself is irreversible
  from the user's side — which by task 389's rule cues Cancel.

- **The SAVE-STATE ladder is the same rule read as four tiers** (task 392;
  `src/lib/save-state.ts` is the vocabulary, `SaveStateBadge` the surface).
  A quiet `--ink-subtle` line for the two REASSURANCE tiers — "Saved · 13:28"
  when everything has landed, "Saving…" in the ordinary gap between a keystroke
  and the 1500 ms debounce; the warm WARNING family once writing has been
  unsaved past `UNSAVED_WARN_MS` ("Unsaved · 3 minutes", with a **Save now**
  button); and for a BLOCKED write, the register of the REASON's interruption
  kind — read off the ONE kind → tone table in `src/lib/interruption-tone.ts`
  through `describeBlockReason(...).tone` (task 571): the alarm ramp only for
  a refusal or a failed write, the two states in which the user's work is on
  no disk and nothing is coming to put it there; the warm WARNING family for a
  netted conflict (task 364's rule — both doors archive first, so a red pill
  would be telling the user something untrue); the LIVE warm family for a
  cowork hold (task 489). The tier says how LOUD, the reason says which
  COLOUR. This paragraph used to read "the alarm ramp only where a gate has
  actually REFUSED", and the badge implemented that as `blocked ⇒ red` — which
  painted a paused conflict and a cowork hold red on the save pill while the
  pills beside it and the band painted the same state amber. Renegotiated in
  place: a PAUSE is not a refusal. Three consequences worth stating, because
  each was a mistake a first cut made:
  - **A reassurance may be collapsed away; a data-integrity state may not.**
    `isSaveTierProtected` decides it once, and `topbarRightCollapsed` / zen are
    read through that — the task-357 rule ("a data-integrity notice must not be
    hideable by a layout preference"), stated for the whole ladder rather than
    per badge.
  - **Past `UNSAVED_ESCALATE_MS` the pill stops being a pill.** The 2026-08-19
    loss ran seventy minutes behind a badge that said the same words at minute 1
    and minute 70, so the escalated tier brings the whole SENTENCE out beside
    it — what happened, and which flow the user has to answer. A warning that
    cannot grow is furniture by the second hour.
  - **A reason with NO way out offers NO button.** The cowork hold clears
    itself; a "Try again" there could only re-report the hold (the door answers
    `cowork`, which names no flow), which is a control that does nothing — the
    pending tier's own rule. `describeBlockReason("cowork").action` is `null`
    and the badge renders nothing where the band renders `recommended: null`
    (task 571, retiring task 489's button).
  The reason vocabulary (`describeBlockReason`) is single-sourced for the same
  reason the tone ladder is: the update banner, the topbar pill and any future
  surface must call a paused conflict the same thing, or the user reads three
  descriptions of one event and concludes they are three problems.

- **The COWORK pen is the ladder's one "happening right now" state** (task 489;
  `CoworkPenBadge`, beside the four data-integrity badges and before the
  `topbarRightCollapsed` gate). While an `/editor/*` skill holds this paper's
  pen the main text is read-only and the autosave is paused, so the badge is
  what makes both legible — "Virgil is editing this paper…". It takes the WARM
  family (`--amber-100` ground, `--amber-500` edge and icon) and not the alarm
  ramp, because nothing here is destructive or even wrong: a skill the user
  asked for is doing what they asked, and the state clears itself. What makes
  it LOUD is that it is present at all, that it names the cause in the user's
  own words, and that its glyph BREATHES — an opacity-only keyframe
  (`.cowork-pen-pulse`, opted in under `prefers-reduced-motion: no-preference`,
  the shape `.omni-entry-slide` already uses). It is the only bar badge whose
  glyph BREATHES, and that is the distinction it is carrying: the posture is
  held by someone else, for now. The one other moving glyph in the bar is the
  compile chip's spinner (`animate-spin`, `CompileStatusChip`) — a progress
  indicator for work the user started, under the reduced-motion exemption for
  spinners (§ reduced motion below), not an opt-in animation; every other
  badge reports something that has already happened. It offers no dismiss, for the
  reason the preservation notice gives — a dismiss would hide the explanation
  while the read-only posture stood — and needs none, because it disappears on
  its own.

- **The document-interruption BAND is the ladder's GUIDED surface** (task 545;
  `src/lib/document-interruption.ts` is the vocabulary, `DocumentInterruptionBanner`
  the surface). Every state that stops or pauses writing — the cowork hold, a
  disk conflict, an external change, a preservation refusal, a failed write —
  renders as ONE band inside the paper's card, sticky under the chrome header
  and above the first prose line: what happened (naming the writer where the
  app can — "Virgil's AI edited this paper", never "another app" for the AI's
  own commit), what Virgil is doing about it, ONE recommended action phrased as
  an OUTCOME ("Use Virgil's edits", "Keep my version"), and the alternatives as
  plain link-buttons beside it. The topbar pills keep their compact chrome and
  take their words from the same vocabulary, so the two surfaces name one event
  with one phrase. Tone follows the rules above and is decided ONCE — the
  kind → tone table AND the tone → token palette both live in
  `src/lib/interruption-tone.ts` (task 571), read by the band, every pill and
  the save badge alike: `live` (the cowork hold — warm family, breathing glyph, and a
  veil that dims the prose to 0.55 while keeping it legible), `warning` (a
  netted conflict), `info` (a change with nothing unsaved), `danger` only for
  the two states in which the user's work is on no disk (a refusal, a failed
  write). No dismiss on any tier: every state clears itself when its cause
  does, and hiding a true statement is the silence the surface exists to end.

- **Two rungs ALIAS the rust scale rather than restating its hex.** That is the
  point, not an optimization. The historical migration record
  (`docs/virgil-design-system/10-audit.md` §8, no longer the spec) complains
  that the relationship between the app's reds is implicit, and a
  re-spelled `#b45757` leaves the two scales free to drift. The alias is to the
  FIXED `--footnote-500`, not the user's `--footnote-color` pref, so retinting
  footnote markers correctly leaves destructive chrome alone.

CI: `src/__tests__/destructive-red-tokens.test.ts` censuses both silos for a red
spelled in a CSS rule body or a `.tsx`, keyed on HUE rather than on a list of
known hexes. That choice is load-bearing: `#fff5f5` — the sixth rust hex the
audit's count of five missed — was found by the predicate rather than by
anyone's list, as was the library page-mark red the census then correctly
excludes as a different family. `globals.css` is empty of them. Each allowlist
entry states a reason, and each set is pinned EXACTLY, so a new site fails CI
while a removal is a deliberate edit.

**The residual, stated.** The hue needle reads hexes, so it is structurally
blind to the other two spellings this section's own token rules warn about —
stock `*-red-N` / `*-rose-N` utilities and decimal `rgba(220, 38, 38, …)`. Both
remaining sets are therefore pinned by the same suite as exact FILE lists, so a
new one still fails CI even though its colour is invisible to the needle. They
are deliberately not repainted: the suggestion-card "Original" dialect is a
designed look needing two rungs this family does not have (a light border and a
dark body ink), the library status chips wear the adjacent `rose` ramp, and the
decimal pair is one CodeMirror theme object whose accent is equally decimal
(`rgba(124, 94, 60, …)` IS `--accent`) plus an Outline wash already scoped by
its own queued task. Each is a visual decision per surface, not a sweep.

### The affirmative / attained family

The destructive family's twin, and its fix sentence closed by asking for exactly
this. Four rungs, same shape, same rule — the choice between them is about
EMPHASIS, not about which surface you happen to be on:

| Token | Value | Role |
|---|---|---|
| `--positive-soft` | `#ecfdf5` | the hover WASH behind an affirmative control (`hover:bg-positive-soft`) |
| `--positive` | `#10b981` | solid positive FILL: the goal-reached bar, the accepted status dot, the Pomodoro done ring |
| `--positive-ink` | `#059669` | affirmative CONTROL ink: Keep on a pending change, "Add" on a bib row, a copied-confirm check (`text-positive-ink`) |
| `--positive-strong` | `#047857` | the strongest positive ink on a light panel: the "goal reached" label, the compile-log "ok" |

Three rules the family carries:

- **ONE ramp.** The two rungs task 286 minted are Tailwind **v3** emerald hexes,
  and Virgil ships **v4** — whose emerald ramp is oklch and renders different
  values (500 → `#00bc7d`, 600 → `#009966`, 700 → `#007a55`). So `--positive`
  has not been what `bg-emerald-500` paints since the v4 upgrade, and that gap
  is precisely what made a raw `emerald-*` utility a real drift rather than a
  stylistic one. The two new rungs are therefore pinned to the SAME v3 ramp
  rather than to what the v4 utilities render: a family assembled from two
  palette generations would re-create the implicit relationship the family
  exists to codify. The cost is measured rather than waved away — adopting
  `--positive-ink` moves the accept-control ink by ΔE ≈ 3.7 (far below the
  ΔE ≈ 17 the `--danger-strong` merge treats as "two statements") and slightly
  IMPROVES contrast on white, 3.77:1 against 3.65:1.
- **Any new "done / met / accepted / keep" chrome consumes THIS family** — never
  a raw `emerald-*`, `green-*` or `teal-*` utility, and never a hand-spelled
  hex. Guard: `src/__tests__/affirmative-green-tokens.test.ts`, the hue-keyed
  twin of the destructive census. Its primary needle is a Tailwind CLASS rather
  than a hex, because that is where this family's literals actually live — which
  is exactly the axis the red census records itself as blind to.
- **A DIFF LEGEND is not an affirmative control.** The suggestion cards' green
  reads only against the red beside it (proposed vs replaced text), so both
  halves are pinned rather than repainted — converting one would leave one legend
  speaking two vocabularies, and repainting both needs rungs this family has no
  member for (a light border, a dark body ink, a placeholder ink). Same reasoning
  the destructive census already records for the red half.

**The pending-AI blue is a family too** (task 1066). An applied-but-unkept AI
change and an open AI request paint ONE light blue (Gabriel, 2026-07-03), and
the chrome that frames that signal wears the same hue: `--pending-ai-tint`
(`#bfdbfe`, the band + request wash; ≡ the TS `PENDING_AI_TINT`, which the band
stamps into `data-tint-color`), `--pending-ai-edge` (the per-change navigator's border — derived from the
tint), `--pending-ai-ink`
(`#60a5fa`, the delete-mode strike). A new pending-AI surface reads this family,
never a `sky-*`/`blue-*` utility — the navigators once wore `sky-200` (h≈231)
beside a blue-200 band (h≈254). Guard: `src/cards/__tests__/pending-ai-tint-family.test.ts`.

**And the control PAIR is spelled once.** Keep / Dismiss on a pending AI change
is `src/components/CommitActions.tsx` — one component, mounted by the margin
`PendingChangePill` and by the applied suggestion card, carrying the buttons,
their four announced strings, their sizing and the check/cross glyph. The one
genuine per-site difference is how the pair answers a POINTER event (a fixed
portal over the editor must not blur the selection; a card inside a lifting
header must not let mousedown reach the lift), so that is a REQUIRED
`pointerPolicy` prop rather than a branch — the two answers are opposite, and
neither is guessable from inside the component. This is the *Buttons* rule
("spell the treatment ONCE per control family, not once per button") applied to
a pair that had drifted into two files under two names.

### The bar status pill (every Virgil-bar status occupant)

Every status occupant of the Virgil bar renders through ONE primitive,
[`BarStatusPill`](components/status/BarStatusPill.tsx) (task 769; task 1214
extended it past the data-integrity badges). That is every row of
`BAR_STATUS_ORDER` in [bar-status-policy.ts](lib/bar-status-policy.ts) — the
list is the table's, not this paragraph's. Since task 1353 that includes the
**modes the user turned on** (Focus view, Helper mode, the collaborator pen
pill) and a running compile: a mode chip is its mode's off-switch, so it lives
in the protected tier and survives the tools' collapse — never hand-placed in
the collapsible group (census: `bar-status-policy.test.tsx`, "mode indicators
are policy entries"). An occupant states its **tone**, **glyph**,
**label**, **actions**, **menu** and (for a readout with controls) **widget**;
the pill decides everything else:

- **Colour** — `paletteForTone` (the alarm family's register, above). An
  occupant never spells a token; a state the tone table does not model names
  its TONE. The pill adds three registers of its own, none an interruption:
  `quiet` — **grey, not an interruption** (surface ground, light hairline,
  subtle ink). Actionability is orthogonal to the register: the paused disk
  watcher is a quiet statement, the update chip a quiet CONTROL
  (`onActivate`), the running timer a quiet WIDGET. And `presence` — the
  collaborator pen readout (surface ground, subtle hairline, body ink); the
  partner's colour arrives as `identityEdge`, identity data on the hairline,
  never a token. And `mode` (task 1353) — a mode the user turned on: the
  selected-toggle tint + ink every pressed bar control wears, rendered as a
  pressed (`aria-pressed`) `onActivate` control whose click turns the mode off.
  Like a pressed `.topbarbtn`, a `mode` pill wears **no visible border** (task
  1422): its edge is `transparent` (the `border` class stays, so its height
  matches its siblings). **Glyph and edge are separate palette fields** — a
  palette's optional `glyph` inks the glyph, falling back to `edge`
  (`glyphInk`, read by the pill AND the in-document band) — so a register
  that wants a strong glyph is never forced into a strong border.
- **Announcement** — `announcementForTone`: `alert` + `assertive` for
  `danger`, `status` + `polite` otherwise. The same table the in-document
  interruption band reads, so a state is announced the same way in both places.
  `presence` is the one register that never speaks (`aria-live="off"`): its
  label is a duration that ticks on every heartbeat. **The pill body is never
  the live region** (task 1390): every hidden item returns null, so a pill is
  born holding its sentence, and a region that appears WITH its text is not
  read out. The bar mounts ONE `BarStatusAnnouncer` (a polite and an assertive
  visually-hidden region, alive for the cluster's whole life) and the pill
  writes its sentence (`announce`, default `ariaLabel`) into it on appearance
  and on change; the visible body is a labelled `role="group"`. The
  in-document interruption band follows the same rule from outside the bar
  (task 1555): it mounts its own region pair through `useLiveAnnouncer` (the
  bar announcer's mechanics) in BOTH its empty and its shown branch, and
  speaks only the kinds no bar pill already speaks
  (`INTERRUPTION_BAR_SPEAKER` — so a state is announced once). The door is
  keep-alive aware (task 1851): inside a hidden keep-alive pane a region is out
  of the accessibility tree, so `announce` only records the latest sentence and
  speaks it once on the pane's show edge (never while hidden).
- **Glyph** — 14–16px stroke, inked with the tone's `edge`.
- **Width** — ONE cap, 280px, on the labelled span; the label truncates and the
  full sentence lives on `data-hint` and in the menu's detail block. The
  kebab MENU has ONE width spec too (`BAR_STATUS_MENU_WIDTH`, 280–360px, sized
  for the sync-conflict file list); `BarStatusMenu` has no width prop, so an
  occupant cannot declare its own (task 1215 — three hand-typed pairs before).
- **Actions** — SIBLINGS of the labelled span, never inside it (a button inside
  a labelled span competes with the span's name), in the bar's one button
  style (`.topbarbtn`, via `BarStatusAction`), always `type="button"`.
- **Kebab** — one kebab, one row (`BarStatusMenuRow`: label, optional detail
  line, destructive-choice ink for a row that deletes), one detail block.
- **Widget** — a resident that is a small readout WITH CONTROLS (the Pomodoro)
  passes them as `widget`: they render INSIDE the chrome, which becomes a
  labelled `role="group"`. Its name is not news, so it speaks only an explicit
  `announce` (the timer's completion) through the bar's announcer. See
  "Compact bar widgets" for the geometry.

The census is `bar-status-pill.test.tsx`, and its subjects are DERIVED, not
named: every `BAR_STATUS_ORDER` row's component (read off `StatusCluster`'s
`statusItems`) renders through the pill, and no component the cluster imports
spells the raw pill class, a private kebab/row, or a menu width. (It selected by `*Badge.tsx`
filename until task 1214, which is how the timer and the collab pill escaped.)
The library's `StatusPill` (entry state, below) is a different family.

### The status-pill tone family (library entry state)

Five tones, three rungs each — `--pill-{green,amber,red,gray,blue}-{bg,fg,edge}`
(declared in `library/styles/library.css`, which `globals.css` imports, so they
are live app-wide despite the filename). They paint the two status axes a
library entry carries: its **bib-auth state** and its **processing tier**.

**The tone is not the renderer's decision.** Both axes resolve through one table
in [`src/lib/library/status-tone.ts`](lib/library/status-tone.ts)
(`bibStateTone` / `indexTierTone`), and every surface reads it — the Library
list's `StatusPill`s, the paper-side Bibliography panel's status chips, and the
bib-entry picker's per-row pill. The rule is not tidiness: those surfaces
describe the SAME catalog row a tab or a click apart, so a per-surface palette
is not theming, it is three answers to one question. Before task 500 there were
four hand-written tables across two silos and they disagreed, most damagingly
about `failed` — the panel collapsed it into the `unverified` branch and
printed **"Unverified"**, and the picker painted it amber and labelled it
"unverified" alongside `manuscript`, `canonical` and `needs-reauth`. So
*"nobody has tried"* and *"we tried and it FAILED"* looked identical on both
surfaces a user reads while writing. Three of the four tables were the filed
finding; **the picker was found by the census**, which is the argument for
having one rather than a sentence.

What a surface DOES own is its label dialect: the list is glyph-dense
(`✓ bib` / `! bib`), the card is a sentence (`✓ Authenticated` /
`! Auth failed`). What it may not own is a colour.

Two per-state decisions worth stating, because both look like drifts and are
not:

- **`manuscript` and `canonical` share BLUE**, and `deep-indexed` shares GREEN
  with `indexed`. Neither pair is a difference the reader has to ACT on — a
  manuscript and a pre-digital classic are both "no registry will ever have
  this"; a deep index is not a different status from an index, it is a better
  one. The distinction lives in the LABEL, which costs no attention. A second
  green is a colour someone has to learn to read.
- **`failed` is the one alarm on either axis.** `unverified` and `needs-reauth`
  are cautions (nothing is known to be wrong), `none` is an absence, and only
  `failed` says an attempt was made and did not work. It takes `--pill-red-*`,
  which is this family's rung of the destructive/alarm ROLE without wearing the
  `rose` palette the chips used to reach for.

The `edge` rung is DECLARED per tone rather than derived with a `color-mix`:
this codebase prefers a named role over a computed one, and five hexes beside
their siblings are reviewable where a blend is not. The Library-list PILL
renders borderless and reads `bg`/`fg` only; both CHIP surfaces — the
Bibliography panel's and the picker's — are bordered and read all three.

**Every `fg` clears WCAG AA (4.5:1) on its own `bg`, and two rungs had to move
to get there** — amber `#856a1c` → `#7f651b` (4.48 → 4.83) and gray `#75716a` →
`#6c6862` (4.01 → 4.57). A hue-preserving shift of a few percent, and it is
this section's own rule read back at itself: the moment the family stopped
being one surface's palette it acquired the obligation its shared use imposes
(10px chips on the paper side beside the list's 11px pills). The gray had been
under AA on the Library list for as long as the family had existed; the CI leg
is what found it, not anyone's reading — which is the argument for having the
leg rather than the sentence.

CI: [`bib-state-tone.test.tsx`](components/library/__tests__/bib-state-tone.test.tsx)
sweeps every state through the REAL components on BOTH surfaces and asserts they
paint the same tone, plus a census with an EMPTY allowlist — no production file
outside the leaf may carry a per-state table that yields a colour (a Tailwind
palette utility, a literal `--pill-<tone>-` token, or a quoted tone name, which
is a colour one indirection away and is exactly the shape the retired `bibTone`
had).

### Which tokens have a Tailwind utility

A token minted in `:root` does **not** get a Tailwind utility for free. Only
tokens re-declared in the `@theme inline` blocks of `globals.css` emit classes
— today the `--ink-*`/`--edge-*`/`--surface-*` scales, `--accent`,
`--accent-light`, `--btn-primary`, `--menu-roving-bg`, `--overlay-scrim`,
`--danger`/`--danger-soft`/`--danger-muted`,
`--background`/`--foreground`,
the four font families and the radius scale. Read the block; don't trust that
list.

Both ways of ignoring the boundary fail **silently**:

- `bg-pod-panel`, `text-par-title-color` — no `--color-*` entry, so Tailwind
  emits **no class at all**. No error, no style, nothing to grep for.
- `bg-amber-50`, `text-amber-600` — a real Tailwind *default* utility, so you
  get a color: the wrong one. `--amber-50` is the repo's warm `#fef9e7`;
  Tailwind v4's `amber-50` is a cooler `#fffbeb`. This spelling satisfies both
  rules above (it *is* a utility, and it is *not* a hex literal) while
  bypassing the token — which is why it has drifted twice and earned a bespoke
  guard (`bibliography-amber-strip-convergence.test.ts`).

There is a third silent failure on the same axis, and it is the loudest-looking
of the three while being the quietest in practice: **a `var(--token)` naming a
token nothing defines.** With no fallback that is CSS's guaranteed-invalid
value — the whole declaration is dropped, and for an inherited property the
element just keeps whatever it inherited. `--mono` and `--serif` were spelled
48 times (44 in `library/`, 4 across three `src/` files) and defined *nowhere*, so every
monospace page-picker, tab label and citekey, and every serif dialog heading,
rendered in the surrounding sans for a year. With a fallback it is *decoration*:
the fallback is the real value, and a retone never reaches it — which is how a
design-system patch's `--pod-shadow-light` outlived the patch, consumed by
`library.css` and instructed by the docs.

> **A `var(--token)` is a claim the token exists.** It must be defined in
> `globals.css`/`library.css`, declared by `next/font` in `layout.tsx`, or
> written at runtime (`setProperty`, an inline style key, a `cssVar:` registry
> row). CI: [src/\_\_tests\_\_/phantom-css-var.test.ts](__tests__/phantom-css-var.test.ts)
> reads all three channels; a fallback-less read of an undefined token fails
> (allowlist EMPTY), and a fallback-carrying one must be recorded in a
> shrink-only census with the reason it is still open.

> **And a fallback on a token that IS defined must agree with it — or go.**
> A `:root` token with a literal value is defined on every element, so its
> fallback can never paint; what it does is MISLEAD, and get copied. Task 1381
> found 67 that disagreed (a purple `var(--accent,#7c5ed4)` on the Library drag
> badge, five different greys "backing" `--ink-muted`) and dropped them all.
> Write `var(--accent)`, not `var(--accent, #7c5e3c)`. The same suite's
> fallback-agreement leg pins it in both silos (allowlist EMPTY); tokens defined
> through another `var()`/`env()` — whose fallback can be live — are out of its
> scope by construction.

> **A `:root` token is declared ONCE — and a preference-backed one, only in the
> PROMOTE-DEFAULTS block.** "What is this token's value?" has one answer: the
> cascade winner. Two `:root` declarations of one token leave the first DEAD;
> the main `:root` once carried 48 hand-written "descriptive" values for
> promoted prefs, 13 drifted from what ships (`--background` `#f8f3ed` vs
> `#ede3de`; `--citation-color` `#555` vs `#6b6245`), and the fallback leg above
> was silently checking against them. Task 1417 deleted them: a promoted
> token's comment stays in its family, its value lives only in the generated
> block, and you retone it via the prefs JSON sidecars. A static surface that
> must name a default before CSS exists (the manifest's colours) DERIVES it
> from `DEFAULT_PREFS` (`src/lib/theme-color.ts`), never copies a hex. The same
> suite fails a token declared twice in top-level `:root` rules (allowlist
> EMPTY); a `:root` nested in `@media` is conditional and is not a duplicate.

**Font families are CHAINS, and they are spelled once.** A `font-family` here
is the user's override pref → the `next/font` variable → the load-window
fallbacks, and every rung is load-bearing. Import `FONT_SANS` / `FONT_SERIF` /
`FONT_MONO` from [src/lib/font-stacks.ts](lib/font-stacks.ts) in `.tsx`; write
the identical chain in a stylesheet (CSS cannot import). Never a bare
`var(--font-mono)` — that skips the user's override — and never a fourth
hand-spelled copy: there were three of the sans chain before the SSOT, two of
them carrying comments about not letting the third drift. A TITLE line (card
titles, par titles) reads `FONT_PARTITLE` + `PARTITLE_WEIGHT` — par-title
family pref → Global Sans → `next/font` sans — so card titles and in-document
par titles answer the same prefs (task 1273; `phantom-css-var.test.ts` fails a
bare `var(--font-sans)` in a component and pins each `.par-title-*` CSS copy
to `FONT_PARTITLE` verbatim).

For a token with no utility, consume it as `var(--token)` — usually the
Tailwind arbitrary value `bg-[var(--pod-editor)]` / `text-[var(--muted)]`,
which is the prevailing form (~190 sites), or an inline `style`. Add it to
`@theme inline` only if it earns a first-class utility; the raw Tailwind
palette spelling is never the answer.

The token scales:

- **Ink** (text, light → dark): `ink-faint`, `ink-muted`, `ink-subtle`,
  `ink-body`, `ink-strong`. Plus `--foreground` for editor body.
  Popover/input placeholder and hint ink is `--ink-muted`; an input's own
  text is `--foreground` on `--surface` (the math and figure popovers are
  twins and read exactly this). Never invent a parallel name (`--text`,
  `--text-muted`, `--input-bg`, `--panel-bg`, `--ink` were all retired,
  task 1263) — an undefined var paints its fallback forever and ignores
  every retone.
- **Edge** (borders): `edge-subtle`, `edge-hover`, `edge-strong`.
- **Surface** (backgrounds): `surface`, `surface-muted`,
  `surface-muted-strong`, plus the warmer `--pod-*` family.
- **Menu selection** (the keyboard-roving "selection square" the L/R/U/D
  arrow cursor moves in an action menu): `--menu-roving-bg` /
  `bg-menu-roving` — a darker, blue-tinted surface (from `--accent-blue`)
  so the active item reads clearly against the neutral `:hover` grey and
  the near-white resting surface. Every menu's roving-active state consumes
  this ONE token (grab, lightning grid+list, heading, tab, MenuBar, the
  color-popover ring, the label-ref/bib comboboxes), so the cursor looks
  the same everywhere and a new menu inherits it for free. This is the
  sanctioned way to tint menu chrome blue — never reach for a raw
  `bg-blue-*`.
- **Footnote rust** (footnote, cut, error): `--footnote-50/100/200/300/500`.
- **Warm amber** (citation, bib, quote): `--amber-50/100/200/500`.
- **Amber attention** (pending request, edit warning — `@/panels/_shared/amber-attention`):
  wash `--amber-50` (chip/callout, full) or `/40` (strip behind body ink),
  hairline `--amber-200`, TEXT ink `--amber-attention-ink` (hover rung
  `--amber-attention-ink-hover`). **The ink clears WCAG AA (4.5:1) on
  `--amber-50` and on the chip's `--amber-100` hover** — `--amber-600` (3.03:1)
  failed it and is now a stroke/tint source only (task 1535;
  `amber-attention-tokens.test.ts`). Consumers spell none of these tokens: the
  chrome comes from the module's exports (`AMBER_ATTENTION_STRIP`,
  `AMBER_PENDING_CHIP`, `AMBER_ATTENTION_INK`, `AMBER_ATTENTION_CALLOUT`).
- **Amber highlight** (the "lit inline atom" role-set): `--amber-highlight-wash`
  (hover), `--amber-highlight-wash-active` (active/selected),
  `--amber-highlight-edge` (border + ring, derived from `--amber-500`),
  `--amber-highlight-ink` (text on either wash). Every inline atom that lights
  up amber — citation pill, label-ref node and its popover, the active
  ref-command button, `.citation-highlight-bib` — consumes THIS set. Before it,
  the four values were re-spelled as raw hexes at all seven rule sites, which is
  how the amber family drifted into five hexes.
- **Inline-atom rest chrome** — the REST half of the set above, and the half
  that drifts, because the lit state is shared and the rest state is per kind.
  Every inline Atom (`ATOM_REGISTRY`: footnote marker, citation pill, label-ref
  chip, inline math) paints its rest look from **preference-backed** tokens:
  `--footnote-color`/`-bg`, `--citation-color`/`-bg`/`-border-color`,
  `--label-ref-color`/`-bg`/`-border-color`. A kind that carries a visible pill
  gets the user the same control its siblings have — the `\ref` chip spent a
  year as the one atom nobody could recolor, its three literals a copy-paste of
  citation's defaults with the tokens dropped (task 194). **A TINTED chip's
  fill DERIVES from its ink** (`deriveLight`, as footnote / note / latex-comment
  do), so a recolor moves the whole chip; only a chip resting on hard white
  (`--citation-bg`) may freeze its fill, because white is neutral under any ink.
  Guard: [src/__tests__/atom-chrome-tokens.test.ts](__tests__/atom-chrome-tokens.test.ts)
  censuses each registry kind's rest rule for raw literals AND checks every
  token it reads resolves to a live preference — so a new atom kind inherits
  both halves the moment its registry row lands.
  The `\today` atom (`.latex-dynamic-node`, task 1335) is NOT a chip: since
  the Sand page it rests as plain prose — no fill, border or padding,
  `color: inherit` — because it is a computed WORD of the sentence (a date).
  With no frame at rest, a hover wash is how it can be found at all, and that
  wash is the NEUTRAL atom hover `--code-bg` (the one `.inline-math` wears),
  never another kind's ink — a date is not a cross-reference, so recoloring
  `\ref` must not move it (task 1620). Nothing opens on click, so it rests on
  `cursor: default` (never `pointer`), upgraded to `grab` only where atoms are
  graspable; with nothing framed at rest it prints as itself and sits outside
  the print flatten (`chip: false`). Both are REGISTRY facets, not per-kind CSS
  folklore: `AtomMeta.opensOnClick` decides `pointer` vs `default`
  (`atom-grab-affordance.test.ts`), and `AtomMeta.chip` puts a kind in the
  print flatten (`print-atom-chip-posture.test.ts`).
- **Rendered math ink** (`--math-color`, pref `mathColor`, shipped `#6b4fa0`):
  the one atom whose chrome is not a pill — KaTeX glyphs, painted by a `color`
  on `.inline-math` / `.display-math` / `.math-popover-preview`. KaTeX's own
  stylesheet declares `color` on nothing and draws its non-glyph marks from
  `currentColor` two ways — `border-color` on `.katex *` (the fraction bar is a
  border-bottom) and `fill/stroke` on `.katex svg` (the sqrt radical is an SVG
  path) — so the wrapper's color is the whole mechanism. It prints in the
  user's ink: the print block flattens only the CHIP atoms (the
  `ATOM_REGISTRY` rows marked `chip: true`) to `color: inherit`, while the non-chip
  colored atoms (footnote marker, LaTeX comment) already print in theirs.
  **A preference is a promise that some
  pixel reads it**: this pref shipped fully plumbed — field, default, dialog
  row, `PREF_TO_CSS`, first-paint seed — and with no reader for its whole life,
  so the picker was an inert control (task 326). Its sibling `mathPrefixColor`
  ("$ delimiters and prefixes") was RETIRED rather than wired, because
  `renderMath` runs KaTeX with `output: "html"` and no delimiter survives into
  the DOM — there was nothing it could ever have painted. Guard:
  [src/__tests__/inert-preference-controls.test.ts](__tests__/inert-preference-controls.test.ts)
  runs the direction `phantom-css-var` cannot — every preference token has a
  reader, and every labelled dialog row moves a pixel.
- **Drag glow** (`--drag-glow-outline` / `--drag-glow-line` / `--drag-glow-knob`
  / `--drag-ring-faint`, plus `--drag-outline-border`): the halo/ring layers
  around a drag affordance, each `color-mix`-DERIVED from `--drag-highlight`.
  Deriving is mandatory, not stylistic: `--drag-highlight` is a **user
  preference** (`dragHighlight`), so a glow spelled `rgba(59, 130, 246, …)`
  keeps painting blue after the user retints the accent — the fill moves and its
  halo doesn't. Same rule as Library edge below: derive from the token, never
  re-spell its channels.
- **Positive / attained** (`--positive-soft` / `--positive` / `--positive-ink` /
  `--positive-strong`): the affirmative counterpart of the destructive family —
  the look a surface takes when a thing the user was working toward is DONE.
  Grew from two rungs to four in task 501, when an accept BUTTON turned out to
  need a hover wash and a control ink that neither existing rung was.
  **See *The affirmative / attained family* above** for the rungs, the one-ramp
  rule and the guard. Deliberately NOT merged with `--status-ok`: that green is a
  member of a traffic light and means "ok" only against `--status-warn` /
  `--status-danger` in the same glyph, while these are shown with no red or
  yellow sibling in view (globals.css states the test).
- **Library surfaces have no outline.** The navigator is text on the canvas, a
  list is a sheet on `--card-shadow-ambient`, and the active folder tab is the
  top of that sheet, drawn by its fill alone (`strokeVar: "transparent"`). A
  paper's reader stands on the canvas. Rules inside a list are `--library-rule`,
  a soft tint of `--border-light`.
- **An edge that must harmonize with a surface** should be `color-mix`-derived
  FROM that surface's var, not a hand-picked hex that a future retone can desync.

Locked aliases (must track each other): `--pod-editor`/`--surface`,
`--h1-color`/`--foreground`, `--h2h3-color`/`--editor-text-color`,
`--scrollbar-hover`/`--muted-light`, `--zen-canvas-cool`/`--topbar-bg`. Each is DERIVED (`var(--partner)`), never
a re-spelled literal, and
[src/__tests__/token-contract.test.ts](__tests__/token-contract.test.ts) fails
if one is flattened back to a literal — "locked" names an invariant here, not
a convention.

**Zen canvas — paint vs colour (task 1177).** `--background` is the canvas
COLOUR and is always solid: ~20 consumers use it as one (`color-mix()`,
box-shadow spreads, gradient stops, `bg-background`). The canvas PAINT is a
separate token, `--canvas-paint` — the colour off zen, and in zen
`--zen-canvas`, a warm-bottom (`--zen-canvas-warm`, sand) → cool-top
(`--zen-canvas-cool` = `--topbar-bg`) gradient with `fixed` attachment. Every
surface that IS the canvas or MASKS as it (EditorLayout's root and main rows
via `.canvas-paint`; the two sticky pod caps) paints `--canvas-paint`, so they
all show the same viewport-pinned gradient and stay seamless. A box-shadow
cannot carry a gradient, so the pod frame's matte ring reads `--canvas-matte`,
transparent in zen. Never assign a gradient to `--background`;
`canvas-paint-census.test.ts` pins it.

| Token | Value | Role |
|---|---|---|
| `--canvas-paint` | `var(--background)` · zen: `var(--zen-canvas)` | the window canvas's paint (root, rows, pod caps) |
| `--zen-canvas` | `linear-gradient(to top, warm, cool) fixed` | zen's viewport-fixed canvas gradient |
| `--canvas-matte` | `var(--background)` · zen: `transparent` | pod frame matte ring (box-shadow) |

**Scrollbars (task 1175).** One width, `--scrollbar-size` (6px), feeds the
styled `::-webkit-scrollbar` (width + height) and is mirrored by the editor's
custom thumb (`SCROLLBAR_THUMB_WIDTH`). The thumb is transparent at rest,
`--scrollbar-thumb` on scroll/hover, `--scrollbar-hover` under the pointer, and
paints 1px inside its track so it reads slimmer than the gutter it holds. The
Firefox `scrollbar-color`/`scrollbar-width` rules live ONLY inside
`@supports not selector(::-webkit-scrollbar)` — unfenced, an inheritable
`scrollbar-color` makes Chromium 121+ drop every webkit rule and draw the fat
native overlay bar over content. Every panel / list scroller wears
`.panel-scroll` (`overflow-y:auto; scrollbar-gutter:stable`) instead of a bare
`overflow-y-auto`, so right-aligned row meta never sits under the thumb; trim
the scroller's right padding by the gutter (`PANEL.list`: `pl-2 pr-0.5`) to
keep the visual inset balanced. A card BODY's own max-height scroll is the
named exception (a gutter would narrow every card's prose).
[src/__tests__/scrollbar-census.test.ts](__tests__/scrollbar-census.test.ts)
pins all of it.

Forbidden in new code: `text-stone-*`, `border-stone-*`,
`bg-stone-*-with-opacity`, hex literals in components, `bg-blue-*` /
`bg-emerald-*` / `bg-red-*` in panel chrome, and **literal corner radii**
(`borderRadius: 6`, `border-radius: 0.375rem`, `rounded-[6px]`) — use the
radius scale below. The guard `npm run check:radius` enforces the radius half.

The **palette half is enforced too**, since task 286 — and it was unenforced
prose until then, which is how one banned `bg-emerald-500` grew to three sites
in one card family with CI green.
[panel-chrome-palette-guardrail.test.ts](panels/__tests__/panel-chrome-palette-guardrail.test.ts)
censuses every raw Tailwind palette utility (`bg-`/`text-`/`border-`/… ×
`emerald`/`blue`/`red`/`amber`/… × a numeric step) in `src/panels/**` plus the
two shared panel/field primitives, and fails any that is not on
`PERMITTED_RAW_PALETTE_LITERALS` — the pre-existing set, keyed `file :: literal`
(not per line: line numbers churn on every unrelated edit above them, so a
line-keyed list would fail for reasons that have nothing to do with colour) and
each carrying the reason it survives plus the task that owns draining it. **The list may only
shrink**: a new literal is TOKENIZE-it, never a new entry. The census is
deliberately wider than the three families the prose bans, because the drift is
one of habit rather than of hue.

That last sentence was a word short, and task 284 paid for it. The habit is
"reach for a colour", and the palette utility is only **one of its spellings** —
the others are the arbitrary-value class (`text-[#857070]`), the inline style
(`background: "#fef9c3"`), the functional form (`rgba(180, 87, 87, .13)`) and
the bare CSS keyword (`"2px solid white"`). The hue-scoped guards could only
ever see *some* of them: `destructive-red-tokens` scans the same `.tsx` files
and did see the arbitrary-value `#b45757` and the decimal wash — it simply could
not judge the other hues, its needle being a red hue window with a 0.15
saturation floor. So the same suite now runs a **second census** over raw colour
VALUES in the same scope, with two exclusions that are decisions rather than
omissions. A `var(--token, #fallback)` fallback is **not** a literal — it is the
compliant idiom (184 hex-fallback reads in `globals.css` across 59 tokens), and
a guard whose compliant form fails is the trap task 204 names. An **achromatic**
value (`r == g == b`, and the `white`/`black`/`gray` keywords with it) is not a
palette choice — the remaining ones are `rgba(0, 0, 0, α)` drop shadows, which
belong to the shadow scale's own task. The chromatic test is exact rather than a
saturation floor, because a floor is precisely what let `#857070` (sat 0.0857)
through the guard that had one. The suite states its own limits — `oklch()`,
percentage-form `hsl()`, and runtime-assembled values are holes, not passes.

**Chrome that MIRRORS the document reads the document's token.** A panel that
re-renders something the editor already draws is not making a fresh colour
choice, and the Outline was the standing proof of what happens when it thinks it
is: its `InlineLabel` is the panel-side twin of the in-prose
`.heading-label-input` — the same `\label{key}` on the same heading — and it
painted stock `blue-500`/`blue-400` where the original reads
`--heading-annotation-color`, a **user preference**. So recolouring "annotations
displayed alongside headings" moved the margin lozenge and left the Outline
behind. Its paragraph-title rows were the same shape against `--par-title-color`
while three sibling surfaces (the prose annotation, the card-title primitive,
the Search breadcrumb) all read it. Before minting anything for a panel, find
what the document already calls the thing.

**Mirror the token, then check the CONTRAST — the copy may render it harder.**
The same adoption that fixes the vocabulary can cost legibility, because the
panel usually renders smaller and lighter than the surface it copies. Measured
against the Outline's own fill (`--pod-panel` #fffdfa) at its 11px/400 rows:
the label ink moved 3.62:1 → **2.94:1** (`blue-500` → `--heading-annotation-color`)
and the paragraph title 4.55:1 → **4.17:1** (`#857070` → `--par-title-color`,
crossing the 4.5:1 AA line). In prose the same blue is carried by the bordered
`.heading-annotation` lozenge, and every other `--par-title-color` consumer
renders at 12.5px/500 — so the token is right and the *rendering context* is
what differs.

**Resolved for the paragraph title (task 2026-08-18-361): a DERIVED rung, not a
second literal.** `--par-title-color-dense` is `color-mix(in oklab,
var(--par-title-color) 85%, var(--ink-body))`, and the Outline's four parTitle
sites read it. It measures **4.76:1** on `--pod-panel` — comfortably over AA,
where 90% lands at 4.55 (over the line by less than a rounding step) — while
retaining 85% of the perceptual distance a user recolour travels, so the
preference the adoption bought is still visible. The generalizable half: when a
panel renders a shared token in a harder context, derive a rung FROM the token
rather than freeze a new literal beside it, and put the measurement at the
declaration. Contract: `src/panels/Outline/__tests__/outline-partitle-contrast.test.ts`,
which does the WCAG arithmetic no palette census can — the token guards ask
whether a `var()` resolves and whether a panel reads a preference, never how
legible the result is.

*Stated limit:* the rung rescues the SHIPPED default, not every choice. A user
who picks a pale ink (a light pink, a gold) is still under AA at any mix that
leaves their hue recognisable — that is their colour, and the rung tracks it
rather than overriding it.

**Accepted residual — the Outline's label-key ink.**
`--heading-annotation-color` at 11px bare text measures **2.94:1** on
`--pod-panel`, and it failed AA *before* the 284 swap too (`blue-500` = 3.62:1):
the adoption deepened a pre-existing shortfall rather than introducing one, and
the "+" affordance beside it is opacity-gated chrome. Recorded rather than fixed
(task 2026-08-18-361, Gabriel-ruled), in the same register as the `--danger`
error-text residual below and the task-195 family: the swap is not reverted, and
raising it is a visual decision about the Outline's density, not a sweep.

That ban is on the **declaration, not the file**: a radius authored as CSS
inside a `.tsx` string (`el.style.cssText = "…;border-radius:6px;…"`), as a
property assignment (`el.style.borderRadius = "3px"`), or as an expression
(`dropOver ? 4 : 0`) is as forbidden as one in a stylesheet, and the guard
reads all four forms. **Transient chrome counts** — drag ghosts, drop
indicators and badges are built this way and are exactly where untokenized
radii have hidden before; `var(--…)` resolves in them normally, since they
mount on `document.body`.

### Radius scale

Corner radii are tokens, the single source of truth — the same rule colors
already follow. Five steps, defined in `src/app/globals.css :root` and mapped
onto the Tailwind `rounded-*` utilities via an `@theme` block, so
`rounded-md` etc. are token-backed and `var(--radius-md)` works in inline
`style`/CSS. Pick by role, not by eyeballed pixels:

| Token | px | `rounded-*` | Use |
|---|---|---|---|
| `--radius-sm` | 4 | `rounded-sm` | in-text marks and small controls: inline marks (highlight, citation/footnote/label/note markers), annotation chips/toggles/delete, `kbd`, scrollbar thumb, icon/topbar buttons, color swatches, inner list rows, form inputs inside a popover, drag-handle hit area. |
| `--radius-md` | 8 | `rounded-md` | primary CONTROL radius: `<Button>`, inputs, segmented controls, copy buttons, tooltips, hint bubbles. |
| `--pod-radius` | 10 | `rounded-lg` | CARD + MENU tier: cards, sub-pods, dropdown/popover menus, floating menus, code / display-math blocks + source-pod code surfaces, figure images. Menus reach it through `--menu-radius` (see **Menus** → Menu surface), never by naming it. |
| `--panel-radius` | 12 | `rounded-xl` | SHEET tier: the page (via `--editor-pod-radius`), sidebar panel pods, docked floating panels, system/font dialogs. |
| `--radius-pill` | 9999 | `rounded-pill` / `rounded-full` | fully-round capsules: status pills, page-scroll lozenges, pgmark chips, drag-ghost badges. |

**A tier token has ONE value in every mode.** No `@media`, state or selector
block redefines `--pod-radius` / `--panel-radius` / `--radius-*` — they are
declared once, in `:root` (and aliased once, in `@theme`). Where a mode must
change ONE surface's corner, that surface reads its own name defaulting to the
tier and the mode overrides the name: the editor pod's chrome reads
`--editor-pod-radius` (= `var(--panel-radius)`), and print flattens THAT, so code
blocks, display math and figure images — content, not chrome — print with the
corners they show on screen (task 2026-10-23-1248; pinned by the
"no tier redefinition" leg of `radius-scale.test.ts`). Source-pod code
surfaces (tex/forest preview, derived, static source, the CodeMirror mount)
are code surfaces and wear the pod tier beside the code block they mirror.

**The BARE `rounded` spelling is `--radius-sm` (4px)** — the same tier as
`rounded-sm`, so the two are interchangeable and neither is wrong. Prefer
`rounded-sm` in new code (it names its tier); the bare form is left alive
because ~200 sites spell it and re-spelling them all buys no pixel. What is
NOT optional is that the tier be *owned*: `@theme` MERGES into Tailwind's
default theme, so a rung the block does not restate keeps a vendor value the
app never chose, invisibly (task 2026-08-25-458). Hence `--radius` is mapped,
and the tiers the app has no token for (`--radius-2xl/3xl/4xl`) are cleared
with `initial` — **`rounded-2xl` and friends do not exist here.** Reaching for
one means giving that tier a token first; the coverage leg in
`src/__tests__/radius-scale.test.ts` fails the build otherwise, since Tailwind
itself just silently emits nothing.

**Allowed to stay literal** (the guard permits these): hairline insertion &
drop-indicator bars (`1px`), perfect circles / dots / avatars (`50%`), and
intentional flattening resets (`0`). A capsule computed from the element's own
size (`borderRadius: width / 2`) is the same "not a corner tier" case, but the
guard can't tell it from arithmetic on a stray literal — mark it `radius-allow`.

**Deliberate exceptions** (do NOT collapse into the scale):

- `--library-manila-radius` (10px) — the "manila folder" corner. The
  folder-tab shoulder arcs (`src/components/chrome/folder-tab-geometry.ts`,
  `MANILA_RADIUS`) and the Library panel body's CSS `border-radius` tangent
  at R=10 by design. Named so the tab geometry and the body border read one
  value; never `--pod-radius`.
- `folder-tab-geometry.ts` `MANILA_RADIUS`/`FOLDER_TAB_SWOOP` sweep constants
  — path geometry, touched at the geometry layer, never tokenized
  (guard-allowlisted).

A genuine one-off can carry a `radius-allow` comment on the line to opt out of
the guard, but reach for that rarely — a new radius almost always belongs to a
tier above.

### Depth — three levels

Elevation is a tier a surface belongs to, not a value it chooses. Each level is
a faint warm edge plus a soft warm shadow, so depth reads as paper on sand
rather than a drawn outline. Pick by what the surface IS:

| Level | Token | Use |
|---|---|---|
| Resting | `--card-shadow-ambient` | cards, docked panels |
| Raised | `--pod-shadow` | the page, menus (through `--menu-shadow`) |
| Floating | `--shadow-float` | floating panels, dialogs |

A new surface takes one of these; it does not get a fourth value. A surface
that needs a firmer edge COMPOSES one: a zero-blur ring over a step read through
`var()` — `--gutter-lozenge-shadow` is `0 0 0 1px var(--gutter-lozenge-ring),
var(--card-shadow-ambient)` — so retuning a step retunes it too. The
shadow-tier census fails any custom property that mints its own blurred layer
outside the three steps (task 1586).

## Typography

| Family | Use |
|---|---|
| `--font-serif` | Editor body, headings, blockquote |
| `--font-sans` | App chrome, panels, marginalia |
| `--font-mono` | Code, math, LaTeX commands |

Each has an `*-override` companion the user can set. Always read the
override first: `var(--font-serif-override, var(--font-serif))`.

**Never write a bare font-family name inline.** next/font loads the real
faces only behind CSS variables, so an inline `fontFamily: "Inter"` (or a
hand-quoted `"Playfair Display"`) silently falls back to the UA default.
Always emit the override-first var stack via `resolveFontStack(name)`
(`src/lib/panel-typography.ts`) — it is total: curated names get their
`FONT_STACKS` entry, unknown names get the quoted literal plus a
heuristic generic tail. Don't write local `fontStack` helpers.

Editor scale: H1 1.75rem/700, H2 1.35rem/600, H3 1.15rem/600, body
1.05rem/400 with line-height 1.6. Panel scale: header 11px/600
(`PanelHeader`), card title `--par-title-size` (0.78rem ≈ 12.5px)/500,
badge 11px/600.

**The UI has five sizes.** Chrome picks from this table and nothing else; the
paper keeps its own scale above. Each rung is a Tailwind utility owned by the
`@theme` block in `globals.css`, which clears the vendor ladder first, so
`text-2xl` emits nothing. **11px is the floor**: nothing readable goes smaller.

| Size | Utility | Use |
|---|---|---|
| 20 / 26 | `text-lg` | page titles |
| 15 / 20 | `text-base` | section headings, dialog titles |
| 13 / 18 | `text-sm` | body, lists, menus |
| 12 / 16 | `text-xs` | labels, buttons, controls |
| 11 / 14 | `text-2xs` | captions, card kind, chips |

**Sentence case, never capitals.** Hierarchy comes from size and weight, so no
chrome sets `text-transform: uppercase` or tracks its letters out. Both cost
reading speed at these sizes and make one interface read as two.

Decorative glyphs (▾, ⋮, +) are icons, not text, and may sit outside the table;
the onboarding gates keep their larger serif display titles. Each exception is
named in `type-size-census.test.ts`.

**UI sizes are integer px rungs** (task 1414). Every named UI size above is a
whole pixel; a half-pixel (`text-[10.5px]`, `fontSize: 12.5`, `font-size:
11.5px`) is a value nobody picked from the ladder — snap it to the nearest
rung for its register (a muted secondary line → 11px, the META analogue).
The only kept half-pixels are READING text, not chrome — the code pane body
(13.5px) and the Library Reader prose (15.5px) — each stated at its site.
rem/em sizes are out of scope (em inside inline atoms is relative on
purpose). Census: `type-size-census.test.ts`.

**Type is viewport-invariant. Geometry adapts to width; type never does.**
There is not one width-based media query, `@container` rule, responsive text
utility (`md:text-*`) or `vw`-sized font in `src/` or `library/` — the only
`@media` blocks are `prefers-reduced-motion`, `display-mode:
window-controls-overlay` and `print`. This is easy to break by analogy,
because the app *does* respond to width everywhere else (the page column is
the remainder after the side rails, and zen keeps that width centred,
`--margin-col-handle-inset` exists for narrow viewports). The reason is
**ownership, not aesthetics**: every editor size is a user preference
(`--editor-font-size`, `--font-headers-h1/-h2/-h3-size`, wired in
`src/lib/preferences-tree.ts`), so a breakpoint or a `clamp(…vw…)` silently
overrides a value the user set by hand and cannot get back. If type must
respond to something, respond to the user's own token via `calc()` — as the
fold-chevron offsets already do — never to the viewport.

### In-card type scale — meta vs content (UI-consistency sweep)

Inside a card body there are exactly **two tiers** (ratified 2026-06-12);
anything at 10.5 / 11.5px is a stray:

| Tier | Spec | Use | Token |
|---|---|---|---|
| **META** | 11px / 500 / `var(--muted)` | row labels ("Type", "Code"), key rows, chips, CODE text, **the card-header kind label** | `.card-meta-label` / `CardMetaLabel` / `CardTypeLabel` |
| **CONTENT** | 12px | entry rows, inputs, previews | `.card-content-row` (or the panel body style) |

**The kind label has one class** (task 1029). The docked header's
`CardTypeLabel`, the `CardKindDropdown` morph trigger, a popped float's
plain-title span (`FloatChrome`) and the suggestion-field section labels all
wear `.card-meta-label` — never a hand-typed `text-2xs font-medium` (that twin is how a popped card's label drifted to
`--ink-muted`, a different gray from its docked self). The class lives in
`@layer components`, so a call site composes `truncate` or a `hover:text-*`
over it with plain utilities. Census: `card-ui-consistency.test.tsx`.

**Outside a card body — the section caption** (task 1333). The small
caption has ONE class per register, and the panel/window body's is
`.section-caption` — 11px / 500 / `--ink-muted` ("Request entry", "Pending requests (n)", "Recent", "Browse",
font groups, the preferences dividers, the compile-log header):

| Register | Token |
|---|---|
| card body (meta tier, kind label) | `.card-meta-label` / `CardMetaLabel` |
| panel / window body | `.section-caption` |
| menu | `<MenuSectionLabel>` — composes `.section-caption` (padding via `padding`) |
| dialog field label | `field-primitives` `register: "section"` (11px by spec) |

Named non-captions: `PanelHeader` (the 11px/600 header scale) and chips (11px,
`rounded`, the membership-chip dialect). A caption in a tinted box takes
`text-[var(--accent)]` over the class (Word Count's "Selection"). Never
hand-type the caption's size and weight — in either case: the uppercase
twin (`text-[11px] uppercase tracking-*`) and the sentence-case twin
(`text-2xs|text-xs font-medium text-ink-muted|subtle|faint` on a panel
`<div>`/`<span>` — the Citations draft "New citation" and "↳ in Footnote N"
escaped this way, task 2026-12-09-1755) both fail. Census:
`section-caption-census.test.ts`.

Mono routes through the override-first stack
`var(--font-mono-override, var(--font-mono)), monospace` EVERYWHERE, not only
in cards (task 1665). Tailwind's `font-mono` and preflight's `<code>`/`<kbd>`/
`<pre>` default ARE that chain (both mapped in `@theme inline`), so a class or a
bare `<code>` honors the user's Monospace pref; inside cards `.card-mono` is the
card dialect (set the size alongside it); a `.ts`/`.tsx` style imports
`FONT_MONO`; a stylesheet spells the chain. The code editors, source pod and
label-ref popover follow the same pref — the pref is described as "Code, math,
and fixed-width text". CODE/key mono sits on the META tier (11px). Census:
`mono-font-chain-census.test.ts`.

**The Library list keeps its columns honest.** A column that does not fit steps
aside whole (`fitColumns`: citekey, then status, then year) rather than clip to a
letter. The title has a floor and takes the slack first; `status` flexes between
a floor its four labels stay readable at and the saved width. A row's controls,
and a status pill with nothing to say, wear `.lib-row-reveal` and come up with the
row, so a list at rest reads as papers.

**Status badges (library cards).** Two documented chip dialects coexist on
the bibliography/citation card's stacked header, distinguished by role, not
drift:

| Dialect | Spec | Use |
|---|---|---|
| **Membership chip** | 11px / sentence-case | "location tags" — which library an entry lives in (Local / Central / a custom library). `provenance-chips.tsx`. |
| **Status badge** | 11px / sentence-case / colored | the entry's *state* — `✓ Authenticated` (bib-auth; "Verified" is retired — F#2) and the processing tier (`Bib only` / `Indexed PDF` / `Deep-indexed PDF`). `library-entry-status.tsx`. Every bib-auth WORD (glyph / tag / noun / chip / tooltip / aria) is a column of `src/lib/library/bib-auth-copy.ts` (`BIB_STATE_COPY`), its colour `status-tone.ts`, its paint `pillToneStyle` — never a per-surface table (census in `bib-state-tone.test.tsx`, task 1708). |

The two dialects are told apart by colour and position, not by capitals.

**Stacked card header (library cards).** The bibliography card header is a
**three-layer vertical stack** — (1) text: author · year · title, full width;
(2) libraries: membership chips; (3) status: the verification + tier badges +
the "Open" link. Stacking (not a single trailing chip row) is what keeps the
title legible when the panel is narrow — a trailing `shrink-0` chip row would
otherwise squeeze the title to one character per line. The library-aware meta
is composed by the panel and passed to the card-agnostic `headerMeta` slot.

### Picker scope — body content only

The per-panel font picker (`usePanelBodyStyle`) styles **body content
only**: entry rows, notes textareas, rich-text bodies. Card titles,
collapsed header lines, kind labels, meta rows, and code rows are
design-system-fixed (the TITLE and META dialects) and override-immune —
never spread a panel body style over them. The canonical title style is
`cardTitleStyle(theme)` (panel-primitives); `CardTitleInput` /
`CardBodyTitle` already use it.

### Card body typography — the two-class rule (A9)

Card *body* text is NOT one size. Every `CardKind` declares a
`bodyClass` in `CARD_REGISTRY` (`src/cards/types.ts`), and
`DEFAULT_PANEL_TYPOGRAPHY` (`src/lib/panel-typography.ts`) is **derived**
from it — never hand-kept — so the declared class and the rendered
default can't drift:

| `bodyClass` | Family · size | Kinds |
|---|---|---|
| `"borrowed"` | Source Serif 4 · **15px** | footnote, archive, example — the apparatus that *quotes document prose*. Same family as main text (17px), one step down for hierarchy. |
| `"sans"` | Inter · **12px** | everyone else — notes, todos, revisions, cuts, citations, bib, **reports** (R11), highlights. |

A panel's default row comes from its primary kind's `bodyClass` (a dev
assertion — `assertPanelTypographyCoverage` — pins that morph siblings in
a panel agree, so a morph never flips typography). The per-field user
override registry (the text-size stepper) sits on top of these defaults.

A `"borrowed"`-class card renders its **compressed** view and any
read-only surface through `BorrowedMainText` (a read-only TipTap clipped
to `compressedLines`), so collapsed cards still show real inline atoms
(citation / `\ref` / inline math) — not a flattened string. Sans-class
cards keep the one-line summary. The empty-body placeholder is the single
`CardEmptyText` component (one `text-ink-faint italic` style), not a
hand-rolled span — and its WORDS are derived too (task 1655): pass
`kind`, and it reads `cardEmptySentinel(kind)` = "empty <noun>" from the
kind's one noun, the collapsed twin of the expanded `cardBodyPlaceholder`.
There is no free-text label; `card-empty-sentinel-census` refuses one.

### A CAPTURED PASSAGE is main text (task 488)

A card that QUOTES a span of the paper — a revision/cutter comment's
"Original" excerpt, a suggestion card's read-only `original_text`, the
Original-text foldout on an applied or pending-AI record — renders that
passage through ONE door,
`CapturedPassage` (`src/panels/_shared/captured-passage.tsx`), and it takes
the **`"borrowed"` (Source Serif · 15px) treatment on every surface**,
whatever the host panel's own `bodyClass` says. Gabriel's rule, verbatim:
*"should be more like an archive card."*

Two consequences worth knowing before you style one:

- The passage inherits the **ink of the block that hosts it** — the door
  deliberately drops `color` from the panel body style, and
  `.captured-passage .rtf-content { color: inherit }` hands it back. That is
  what preserves the red "Original" / green "Suggested" cue the
  suggestion-field vocabulary assigns; write the colour on the HOST block's
  class, never on the passage.
- It is a **quote inside a card, not a body**, so the same rule drops the
  2.5rem min-height and the vertical padding `.rtf-content` reserves for a
  caret.

The collapsed one-liner uses the door's own `capturedPassageOneLine`, so the
cue and the expanded excerpt cannot disagree. EDITABLE fields stay plain
textareas over the raw bytes — the apply path splices bytes, so the string
must stay authoritative wherever the user can type.

### The card kind-chevron (morph) — A9

A polymorphic panel (one panel hosting a kind PAIR — Notes
note↔highlight, Revisions / Cutter comment↔suggestion, Reports
report↔report-request) renders a **chevron-down kind dropdown** in the
card header (`CardKindHeader`, options = `cardKindsForPanel(panel)`),
docked AND popped (via `chromeSlots.title`). Picking the sibling morphs
the card *in place* through the one chokepoint
(`convertCardWithRemap`): it salvages fields via the registered transform
(`registerCardMorph`), keeps a popped float alive (float-key remap), and
confirms first when the morph is `lossy` (drops a body / byline that the
target can't hold — `CardMeta.morph.lossy`). Never a one-way "+X" button.

Numerals tabular for any list of numbers. Italic only in blockquote and
the AI-marker label. No letter-spacing on body text.

## Spacing & icons

4-pixel grid — and it is a prohibition, not a preference. Spacing comes from
Tailwind's scale (half-steps included: `0.5`=2, `1.5`=6, `2.5`=10); don't
hand-author `p-[5px]` or `gap-[7px]`. The **one** exception is aligning to a
non-grid asset — an icon's optical center, a fixed glyph width — and a site
that takes it says what it aligns to, in an `aligns: <what>` comment on the
line or directly above it. A shared off-grid value is a TOKEN, not a repeated
literal: the Virgil-bar seam cluster's lift is `mb-[var(--bar-seam-lift)]`,
defined (and annotated) once in `globals.css`. A value that is ARITHMETIC on
another value (grip width + gap, one button + a gap per corner slot, prose
floor + gutters) is derived in code from its sources, never hand-added.
Enforced by `npm run check:spacing` (`scripts/check-spacing-grid.mjs`, the
radius guard's sibling; contract `spacing-grid.test.ts`): an arbitrary
Tailwind spacing utility passes only as a `var(…)` or with the `aligns:` note
(task 821). The same rule reaches every other spelling (task 1060): CSS
declarations (stylesheets, `cssText`, `[padding:…]`) and inline style-object
keys are judged on their px value — an odd px above 1 or a fractional px needs
the note; `em`/`rem` prose rhythm is outside the pixel grid. A mark that sits
beside a multi-line label aligns to the label's FIRST LINE by a line-height box,
never a hand-tuned top offset: wrap it in a box one line tall (`h-5` for
`text-sm`) and centre it — `RadioMark`'s `firstLine` prop is the door (task 1282
retired its consumer's `mt-[3px]`). `--pod-gap: 10px` is the canonical pod-to-pod gap;
don't override.

Four icon-button sizes: `iconbtn-xs` (16×16 — card/float header
chevrons, dense-row dismiss X's and copy buttons), `iconbtn-sm` (20×20 —
the panel-header tier), `iconbtn-md` (24×24, default), `iconbtn-lg`
(32×32). The visual SVG inside is smaller than the button (12, 14, 16, 20
respectively); the whitespace is the click target.

**The box→glyph ladder is structure, not caller discipline** (task
2026-10-23-1249). Each rung is a token pair on `:root` — `--iconbtn-{size}`
(box) and `--iconbtn-{size}-glyph` — and the utility sizes a direct-child
SVG from the glyph token at EVERY size, deriving the padding as
(box − glyph) / 2. So a caller's own `width`/`height` cannot move a glyph
off the ladder; write them equal to the rung anyway (the larger dimension,
for a non-square glyph), because CI reads them. Pick the box by the glyph
the control wants: a 10–12px glyph is `xs`, not a loose `sm`/`md`. Code
that needs a box size (an overlay pitch, a centring offset) reads the token
— `var(--iconbtn-sm)` — and never restates the number. A glyph that must
sit off the ladder says so at the site:
`data-iconbtn-glyph="<reason>"` on the button opts its SVG out (the
Toggle-sidebar button keeps the icon strip's 18px). CI:
`iconbtn-glyph-ladder-census.test.ts`.

**Every icon-only `<button>` wears one — or says why not, at the site**
(task 826). CI (`icon-button-a11y-guardrail.test.ts`, leg E, no allowlist)
requires `iconbtn-{size}` / `topbarbtn` in the tag, or a
`data-iconbtn-exempt="<reason>"` attribute naming one of the exceptions
below (or another real reason a reviewer can argue with). The reason
travels with the code, so the next copy-paste sees it. A button a SHELL
renders from a forwarded class prop counts too (task 1323): an icon-only
`<AnchoredMenu trigger={() => <svg/>}>` takes the rung in its
`triggerClassName` (e.g. `"iconbtn-sm iconbtn-meta"`), and the exemption
attribute goes on that call tag.

**What `iconbtn-*` deliberately does NOT model.** These are icon-only
buttons in shape but not in spec terms; each has state or context the
three utilities can't express, so a hand-rolled implementation here is
*correct*, not drift. Don't "sweep" them — and don't re-report them as
a finding:

- Topbar / sidebar-strip / tab-close buttons with accent-text hover or
  stateful `aria-pressed`-style active styling (`bg-[var(--accent-light)]`
  + inset shadow). Their own utility is `.topbarbtn` (see **Interaction**).
- Formatting toolbars (`BibEntryCard`, `RichTextField`, `MenuBar`, the
  floating toolbar shell) — own active-state styling plus a dark-context
  inverted variant `iconbtn-*` can't express.
- Outline chevrons (10×10 / 12×12 SVGs) — sub-spec sizes by design.
- `ItemMenu`'s panel-header trigger (`align="left"`) — bare button by
  design, no rounded lozenge.

**An icon button states its INK through an `iconbtn-` VARIANT, never a
`text-*` utility.** `globals.css` is UNLAYERED and `.iconbtn-*` writes `color`
at BOTH rest (`--ink-muted`) and hover (`--ink-body`), so on an element carrying
one of the four sizes every Tailwind `text-*` / `hover:text-*` paints nothing,
whatever the class order — it is dead where it agrees with the default and a
silent bug where it does not. The vocabulary:

| Variant | Ink |
|---|---|
| *(none)* | `--ink-muted` at rest, `--ink-body` on hover — the default |
| `iconbtn-meta` | `var(--muted)` at rest (the 11px META tier), default hover |
| `iconbtn-danger` | `--danger` at rest AND hover, on `--danger-soft` — a control that reads destructive at a glance (a card's trash button) |
| `iconbtn-danger-hover` | default rest, `--danger` on `--danger-soft` when you reach for it — a per-row remove X |
| `iconbtn-toggle` | the accent-on-tint "this mode is on" state, at `aria-pressed="true"` |
| `iconbtn-on-dark` | the low-alpha hover fill for a button on a tinted parent — the bar-pill kebabs, the Bibliography amber request strip |

**Danger paint is for a verb that DESTROYS** (task 1710). A remove control that
only HIDES something the user does not own — an error card's session dismissal —
is "Dismiss", a neutral ✕ on the default ink, never the red trash. A card kind
declares which it is once, `CARD_REGISTRY[kind].removeVerb`, and `PanelCard`
picks the corner control's glyph, paint and word from it; a hide also owes its
way back (the Errors panel's "N dismissed · Show").

**Naming is a rule, not a habit:** `iconbtn-<role>` states the ink at REST (and
owns its own hover); `iconbtn-<role>-hover` states the HOVER ink only. A rest-ink
variant is spelled `:not(:hover)` so it cannot win the hover state on a
source-order tie. CI reads all of this:
`color-token-consumers.test.ts` → "an icon button states its ink through an
`iconbtn-` VARIANT" (allowlist for the utility: EMPTY; a variant with no caller
needs a stated reason).

**A sanctioned hand-roll still owes the two things `iconbtn-*` was
carrying for it**: the accessible name (`iconHint`, see **Hints**) and
the focus indicator (`.focus-ring`, see **Interaction**). Those are not
part of the look, which is the only axis these exceptions buy — the
same rule the resize-gutter family states about its own one exception.
A roving MENU row is the exception to the second half and not to the
first: it is `tabIndex={-1}` and shows `data-active` instead, so it
needs a name and no ring.

Icons are outline only, one line weight, round caps and joins, single color
(`currentColor`). **The weight is not a number in the markup.** A stroke of 2 on
a 24 grid and 1.5 on a 16 grid are different lines at the same size, so
globals.css ("One line weight") sets it once with `non-scaling-stroke`: 1.5px
for an icon of 14px or more, 1.25px below that. It reaches every `<svg>` that
draws with a stroke, at zero specificity, so a real rule can still win (a folded
chevron does). A glyph that is not a line of this weight, such as a ring, a tick
or a checkbox, carries `data-icon-weight="own"`. The `strokeWidth` a glyph
declares is its fallback (`icon-stroke.ts`); a glyph declares it ONCE, on its
outer `<svg>`, and a child never overrides it.

Draw a symbol, do not type one: a `<text>` glyph takes the font's weight, which
is how `#` came to look bold beside its neighbours. The menu-trigger caret is the
`MenuCaret` leaf (`src/components/icons/`, down/up), never a hand-copied
polyline; an INLINE caret sizes to the text it trails (the card-kind
trigger's 9px), a button-only caret takes its `iconbtn-*` rung. A mark stays solid only where the solid IS the mark: dots, grips, the bold tile, a pinned pin. The **fold
chevron** is a STROKED exception to the width: the shared
`margin-fold-chevron` control (heading fold + source-pod collapse) and the
Outline twisties draw one glyph, `FOLD_CHEVRON_GLYPH` in
[src/lib/fold-chevron.ts](src/lib/fold-chevron.ts) (vanilla
`buildFoldChevronSvg`, React `FoldChevronGlyph`), at stroke 1.5 at rest —
the margin control bumps it to 2 and paints `--footnote-color` when
folded (globals.css `.margin-fold-chevron.is-folded`).

The **external-link / "open in new tab"** glyph (`ExternalLinkIcon` —
`src/components/icons/`, a lucide box-with-arrow leaf, 12px default) is the
shared mark for opening a library entry as its own tab; like `DropChevrons`
it is a domain-neutral leaf (no card/library imports) so any surface —
bibliography cards, citation cards — can reuse it.

The same holds for the other shared leaves in `src/components/icons/`:
**`CopyIcon`** (lucide two-sheets, 12px default) is every "copy to clipboard"
or "there are two of these" mark, and **`CloseIcon`** is every close or remove
"×" — window and panel close, tab close, a per-row remove. **`CheckIcon`** is
every "✓" (a copy button's "Copied" flash, the Keep half of `CommitGlyph`, an
"already added" badge), and **`StepCaret dir`** is every previous/next "‹ ›" of
a stepper (distinct from `MenuCaret`'s up/down and `JumpChevron`'s jump) —
task 1664. **`PlusIcon`** is every add / new / create "+" (its rung follows
the edge: small at ≤14px), and **`KebabIcon`** is every "more" overflow
trigger — one dot radius (`KEBAB_DOT_R`), `orientation` horizontal in bars,
lozenges and card headers, vertical on `ItemMenu`, `tight` to crop a slim
trigger to its dot column — task 1729. The caller picks only `size`. A sized glyph takes its edge as `size`, which the leaf stamps as
the `width` attribute; that attribute is what the small stroke rung keys on, so
an inline `<svg>` that strokes always declares `width` too, never a size class
alone. `icon-leaf-census.test.ts` reads these rules: a leaf's path data has one
speller (the copy mark, the "+" and the kebab are matched by SHAPE — one
rounded rect plus one open corner-run path; both centre strokes of the 24 grid;
three equal, evenly spaced circles on one line — so a re-spelling cannot slip
past), every stroked svg has a `width`, no child carries its own
`strokeWidth`, and the off-rung literals that predate it are a per-file ratchet
that only goes down (task 1612).

Marginalia margin icons are 14px (`MARGIN_ICON_SIZE`), rendered via the components in
`src/components/editor-layout/panel-icons.tsx`.

## Interaction

Five states. One implementation each.

- **Hover.** Two utility classes, and **no third spelling**: `hover-on-light`
  (resting bg is white-ish) and `hover-on-dark` (resting bg is a darker pod —
  the Virgil bar, a pod header). Pick by resting bg; never hand-roll a
  `hover:bg-*`, and never reach for a BORDER token (`--edge-subtle`) as a fill.
  If a surface genuinely needs a heavier hover, that is a new named role with
  its own token and its own declaration. CI reads this rule:
  `color-token-consumers.test.ts` → "the neutral hover has ONE spelling per
  resting bg" (allowlist for `--edge-subtle`: EMPTY — and since task 1659 the
  needle reads EVERY fill spelling, resting and pressed too, not only
  `hover:`; a progress track takes its own `--track-bg` role). **The rule holds in a
  stylesheet too** (task 1438): a node-view control styled by its own class
  (the figure chrome's buttons and −/+) WEARS `hover-on-light` in its JSX and
  its `:hover` rule spells only the ink/border cue — never a fill. Its resting
  fill is written `:where(.host) .control` so the utility's (0,2,0) hover
  out-specifies it. Every globals.css `:hover` rule that paints a background
  is censused ("a stylesheet :hover paints a fill only as the SSOT or a stated
  role"); a new one is a control (take the utility) or a named role row.
- **A hover utility owns the element's whole transition.** `hover-on-light` /
  `hover-on-dark` / `iconbtn-*` / `.topbarbtn` are UNLAYERED, and Tailwind's
  `transition-*` lives in `@layer utilities` — so the utility wins whatever the
  class order, and **adding `transition-colors` or `transition-opacity`
  alongside one does nothing.** That is why each now names a property list that
  is a strict SUPERSET of `transition-colors` plus `opacity`, at one 120ms
  ease-out: spell `hover:text-*`, `hover:border-*`, or a `group-hover` opacity
  reveal and it fades at the shared timing with no transition utility of your
  own. `transition-delay` is left unset, so `delay-*` still composes. The one
  shape that must NOT take a hover utility is an element whose own transition is
  **broader** — `transition-all`, which also carries transform and filter
  (`<Button>`'s `BUTTON_BASE`). Such a site keeps its hand-rolled hover, on the
  SSOT's own token, and says so in place with a `hover-on-light-exempt:` marker.
  **A DISABLED control paints no hover fill** — the same unlayered fact one
  state over: `disabled:hover:bg-transparent` is a layered utility and loses, so
  the two hover classes model `[disabled]` / `[aria-disabled="true"]` themselves
  (their `iconbtn-*` / `.topbarbtn` siblings already did, via `pointer-events:
  none`; these kill the FILL instead, because they are worn by non-button
  elements whose cursor and tooltip must survive). Never re-spell it at a call
  site.
  Hover **never changes elevation** — no `hover:shadow-*`, no lift. Shadow
  here is a property of the surface tier (pods/cards carry their ambient
  shadow, floats carry `--shadow-float`, and a DRAG GHOST — the translucent
  copy that follows the cursor on the topmost layer — carries
  `--shadow-drag-ghost-filter`, authored in the `filter:` form so
  `drop-shadow()` hugs the clone's composited alpha instead of its bounding
  rect; a lift is a LAYER, not a size, so a 20px inline atom and a 150px
  Library tab take the same reach — and a TS ghost gets it only through
  `stampDragGhostLayer`, never from its caller; see "Drag ghosts"), not a
  response to the cursor. A small FLOATING CHIP or popover over the editor
  (the pending-change pill, the hint tooltip, the drop-mode Save/Cancel
  chip, the stale-PDF badge and compile-running chip, the label-ref,
  math and figure popovers, every menu, the toast, the floating zap
  trigger, the Library page-number lozenge, the outline focus-band
  handles) takes the menu rung,
  `--menu-shadow` — by NAME, even where it equals the pod's today
  (the menu rung aliases `--pod-shadow`); an IN-FLOW chip
  or sticky header (outline pod chips) takes the card ambient rung,
  `--card-shadow-ambient` — ONE token, since they sit among cards (task
  1247). Text on the gutter's own ground (the notice strip, the Stack
  button) takes no rung at all. No site authors its own:
  `shadow-tier-census.test.ts` fails any Tailwind `shadow`/`shadow-sm…2xl`,
  any non-`var()` `shadow-[…]`, and any literal blurred layer outside a
  `:root` token definition — rings (`0 0 0 Npx`) and `inset` seams are
  not elevation and pass (task 818). It also checks the RUNG (task
  1059): the floating population above is a declared list that must
  read `--menu-shadow`, and is also DERIVED — any `position:
  absolute|fixed` surface whose shadow reads an ambient rung fails
  (task 1247); the in-flow list must read `--card-shadow-ambient`; and a
  ternary on a state (active/selected/hover/open…) whose branches differ
  in an elevation read fails — a selected row swaps bg/border or wears
  `--control-selected-inset-ring`, it never lifts; a shadow token is read bare (`var(--tok, X)`
  is a dead, driftable fallback — `:root` always defines it); and a
  ring's colour is a token read (`--focus-ring-shadow`, or `color-mix`
  over a colour token), never a hand-picked rgba/hex;
  there is not one hover-elevation rule in either silo. Border-color hover
  *is* sanctioned and prescribed — it is the card rule (transparent →
  `edge-hover`). The exception is icon buttons
  (`iconbtn-*`, `.topbarbtn`): background and text color only, never a
  border.
- **Selection.** Always themed. There is no default selection color.
  Each card kind wears the selection halo in its own theme's tint.
- **Focus.** `.focus-ring` — or `.iconbtn-*` / `.topbarbtn`, which bake the
  same thing in. **Never a Tailwind `focus-visible:ring-*` utility.** All four
  spellings resolve to ONE declaration block in `globals.css` (`outline: none`
  + `box-shadow: 0 0 0 2px var(--edge-strong)`), so the ring cannot drift into
  four rings; `.focus-ring` is that indicator UNBUNDLED from geometry and
  palette. Inputs use a thicker border instead of a ring.
  Reach for `.focus-ring` on a
  control the size utilities genuinely don't fit — a 10px outline chevron, an
  inline-styled library control. A two-state icon toggle is NOT such a case:
  it takes `iconbtn-{size} iconbtn-toggle` + `aria-pressed`, whose pressed
  paint replaces an accent-when-active ink, and an exemption whose reason
  cites a state must declare it (`aria-pressed`/`aria-expanded`, task 1305). It is not an escape from `iconbtn-*`: if the
  utility fits, take the utility. Never leave the UA default
  ring, and never strip it bare: `outline: none` is legal only where the same
  rule supplies the replacement — a `:focus`/`:focus-visible` rule over the same
  selector drawing a border, box-shadow or outline; a background swap is not
  one (CI: `icon-button-a11y-guardrail.test.ts` → "a stylesheet that strips the
  outline supplies the replacement", task 1264). The rule has no icon/text
  fork: a TEXT `<button>` takes `.focus-ring` exactly as an icon one does
  (same file → "a text button carries the app's focus ring", a shrink-only
  per-file ratchet, task 1660). The stated exceptions are
  document surfaces (the caret is the indicator) and TRANSIENT inline-rename
  inputs — mounted only for their edit session and focused on mount, so focus
  is the only state they ever have and their underline is the indicator. A
  PERSISTENT tab stop (the figure width box) is not transient. One caveat with teeth — an element whose
  elevation is an INLINE `box-shadow` can't be ringed at all (inline beats the
  sheet), and adding `.focus-ring` there deletes the UA outline while supplying
  nothing. That element takes **`.focus-outline`** instead (task 554): the SAME
  2px `--edge-strong` edge drawn with `outline`, the free property there,
  declared next to `.focus-ring` in `globals.css` so the two spellings cannot
  drift into two looks. Both live behind ONE door,
  [`focus-indicator.ts`](components/focus-indicator.ts) — `withFocusIndicator`
  — so a shell APPENDS one rather than hand-spelling a class. `StackIcon` stays
  allowlisted with the UA outline: it never stripped one, so it has nothing to
  restore. One
  standing exception, deliberate: a **contenteditable** surface (the
  `.tiptap` body, the float bodies, `RichTextField`, `BorrowedMainText`)
  strips with no replacement because the caret is the indicator. **A card
  wrapper is no longer the second** — RENEGOTIATED (task 554). It used to strip
  on the ground that themed selection is the indicator, which is true of what a
  MOUSE user sees and left a keyboard user arrowing a panel list standing on an
  unmarked card; and the strip was spelled by hand at six call sites as
  `focus:outline-none`, which fires on `:focus-visible` too, so each of them was
  spelling the half of an indicator that DELETES one. `PanelCard` renders that
  root, so it supplies `.focus-outline` (its ambient lift is an inline
  `box-shadow` — the caveat above, on the one surface that was also stripping),
  and themed selection stays the primary cue: the class is `:focus-visible`-only,
  so no mouse user sees a change. Everything else that
  takes keyboard focus supplies a ring, an outline, or a thickened border.
  **A focus indicator never reaches paper** — it is editor state by definition
  ("What reaches paper" below), and `.focus-outline` is the one member that
  would: an `outline` is painted like a border and prints with DEFAULT
  settings, where `.focus-ring`'s `box-shadow` needs "Background graphics"
  and every `iconbtn-*` wearer is chrome the print block already hides.
  (Honest state: of ~55 `outline-none` sites ~24 supply nothing; most are the
  contenteditable exception. The `BibEntryCard` request-note input and the
  three chromeless strip search boxes moved onto `<Input tone="bare">` (task
  2026-12-09-1754), and a raw TSX field can no longer strip bare unseen —
  `field-chrome-guardrail.test.ts`; `ManageStylesModal`'s already-`edge-strong`
  field is the remaining named gap.)
- **The focus indicator owns the element's `box-shadow`** — the same cascade
  fact as the hover bullet above, read one property over. `.focus-ring` /
  `.iconbtn-*` / `.topbarbtn` are UNLAYERED and Tailwind's `ring-*` is
  implemented AS `box-shadow`, so on any element carrying both, the class wins
  whatever the class order and the `ring-*` utilities paint nothing. So:
  **`ring-*` is for a DECORATIVE, non-focus ring only** — a drop-target halo, a
  selection ring, a hover lift — **and never on an element that also carries
  `.focus-ring` / `iconbtn-*` / `.topbarbtn`.** An element that genuinely needs
  to show two things at once gives them two different PROPERTIES (`outline` is
  the free one, and does not collide), and a ring's colour is a token, never a
  raw Tailwind palette value. CI reads this rule:
  `icon-button-a11y-guardrail.test.ts` → "a focus indicator has ONE mechanism"
  (allowlist: EMPTY, both legs).
- **A component that OWNS a focusable element supplies its focus indicator.**
  Where a shell renders the `<button>` / `<input>` / card root itself and takes
  only its CLASS from a prop, the indicator is the SHELL's obligation, stated
  once beside the ARIA and the drag isolation it already owns — not N callers'
  to remember. Every member enters ONE door,
  [`focus-indicator.ts`](components/focus-indicator.ts)'s `withFocusIndicator`,
  which APPENDS. **Append, never `??`-replace** (task 554): a caller's class is
  its own (geometry, ink, spacing) and the indicator is the shell's, so the two
  compose. `className ?? DEFAULT` is the trap — where the default IS the
  indicator (the retired `PopoutButton`'s `iconbtn-sm`) any class-passing caller silently
  deletes it, and where the default has none either (`OpenEntryLink`,
  `HexColorField`'s swatch, whose "default" is a default PARAMETER — the same
  shape one spelling over) both branches are bare. Unbundling the indicator from
  the geometry is what lets a caller REPLACE the geometry (passing `iconbtn-xs`
  to a shell whose default is `iconbtn-sm` is deliberate) and still be
  guaranteed the ring.
  The members today: `<Button>`, `<AiRequestCheckbox>`,
  `<AnchoredMenu>`'s trigger (task 507 — the element that KEEPS DOM focus while
  the menu is open, so it hosts `aria-activedescendant`, and five of its eight
  consumers spelled no indicator at all), `<OpenEntryLink>`, `HexColorField`'s
  swatch, and `<PanelCard>`'s root — which takes `.focus-outline` rather than
  the ring, because its ambient lift is an inline `box-shadow`. `<Input>` /
  `<Textarea>` / `<Select>` are members with a STATED POSTURE instead: the
  border thicken is their indicator, marked in place as
  `focus-indicator-posture:` at the element. A caller that genuinely composes
  its own — the inline-`box-shadow` shape, which no stylesheet ring can
  override — says so (`AnchoredMenu`'s `triggerOwnsFocusIndicator`) and keeps
  the UA outline; never a silent skip. The consequence for callers: a
  shell-owned element whose indicator is the RING may NOT carry a `ring-*` or an
  inline `boxShadow`, since the appended class owns `box-shadow` there (the
  bullet above) — a shell on `.focus-outline` is free of both, which is the
  whole reason that member exists. A decorative
  hover affordance on a ringed element takes another PROPERTY —
  `border-color` is the free one (`edge-hover` → `edge-strong`, the same shift
  the bordered-pill hover rule uses); `outline` is NOT, because the ring rule
  sets `outline: none`. CI:
  `icon-button-a11y-guardrail.test.ts` → "a SHELL that owns a focusable element
  supplies its indicator" — population DISCOVERED from the shells (every
  className-ish prop that reaches a focusable element the shell renders
  itself), never a tag list; allowlists EMPTY.
- **A control is a `<button type="button">`.** `role="button"` on a `<span>`
  or `<div>` is a three-part promise — announced operable, so focusable
  (`tabIndex={0}`) and activated by Enter AND Space — and spelled by hand it is
  three chances to keep two of the parts (task 536: the figure lozenge's `#`
  and `×` announced the role, the `#` with an `aria-pressed` a keyboard user
  could not flip, and were neither focusable nor key-bound; the heading
  strip's twin spans said the same through `setAttribute`). A native button
  supplies all three, plus `disabled` semantics and `.focus-ring`, and inside
  a NodeView it is also what keeps a keystroke OUT of the document (TipTap's
  default `stopEvent` answers true for a `BUTTON` target). The one shape that
  cannot be a button is a CONTAINER holding other interactive content (a tab
  with its close button, a list row with its actions, a title strip with its
  `×`) — HTML forbids interactive content inside `<button>` — and that shape
  takes `activatableProps()` (`src/lib/activatable-props.ts`), the ONE
  spelling of the role, whose target guard keeps a key on the nested control
  from also activating the container. Chrome revealed on `:hover` is revealed
  on `:focus-within` too, or it is not a tab stop at all (`display: none`
  removes it from the sequence). CI: `role-button-census.test.ts` — no
  production file spells `role="button"` in either medium; allowlist EMPTY.
  The same defect one step EARLIER is a `<div onClick>` with no role at all
  — a control the mouse can reach and Tab cannot (task 956: every Outline
  row and rename/label trigger, while the rows' fold chevrons were buttons,
  so Tab walked a column of "Expand section" stops that could fold a section
  but never reach it). A `<div|span|li>` with an `onClick` is either a pure
  `stopPropagation`/`preventDefault` guard, spreads `activatableProps`, or
  states `data-click-exempt="<reason>"` at the site (a pointer convenience
  with its own keyboard path, e.g. a list's empty-area deselect). CI: the
  same census, "the click-only control" — `src/panels/**` allowlist EMPTY,
  `src/components/**` a shrink-only ratchet.
  And the same defect on a REAL `<button>`: one that must act on
  `mousedown` (before a press blurs a field, beats a card's focus-driven
  select, or wins a click-outside commit) is keyboard-dead if it acts ONLY
  there — Enter/Space dispatch a `click`, never a mousedown (task 1257: the
  card rich-text toolbar, Pop-out/Dock, the math popover's Cancel). Such a
  button spreads `pressProps(action)` (`src/lib/press-props.ts`; a DOM button
  takes `bindPress(el, action)`): the mousedown leg plus a click leg that runs
  only for `detail === 0`, so a pointer press never double-fires. A press that
  STARTS A DRAG states `data-press-exempt="<reason>"`. CI: the same census,
  "the mousedown-only button" — allowlist EMPTY.
- **Active.** `translate-y-[0.5px]` on press.
- **Disabled.** `opacity-40 pointer-events-none` — for STANDALONE buttons.
  A menu ROW greys differently, by ink alone (`text-ink-faint`, no opacity),
  and takes it from `src/components/menu/row-tone.ts` (task 967) — see "A
  command surface RENDERS its verdict". So does a menu's icon CELL (the
  lightning grid, task 986): a menu cell is not a standalone button.

**Topbar buttons.** Every button in the 32px Virgil bar (`--bar-base-h`; taller only under WCO) uses
`.topbarbtn` (add `.topbarbtn-icon` for icon-only). One height (24px),
uniform padding, the standard hover/press/focus/disabled states baked
in. Toggle/"on" state via `aria-pressed="true"` — the utility paints
the accent tint. Don't author bespoke padding, hover, or active
classes for topbar buttons; if you need a new visual state, extend
`.topbarbtn` so every sibling stays in sync.

**The bar keeps four controls out**: the Text/Code/PDF switch, Compile, AI
requests and ⋯. Compile is a soft tile (`.topbarbtn-tile`), one step deeper than
the bar, because it is not something you do often; nothing on the bar is filled. A tool
used now and then is a row in ⋯ (`BarMoreMenu`), not another icon, and an off-
switch for a state the user is in (the Zen button, a mode chip) is the only
reason to add to the bar.

**Omni bin pill.** The count-pill control in the Omni cascade that
collects cards which can't render inline, the unanchored bin, is
`.omni-bin-pill` (`globals.css`). In the gutter layout it is compact, an
anchor icon and the count on the right lozenge (`data-compact`). Otherwise it's text
on the gutter's ground, `--ink-muted`, with a wash and `--ink-body` on
hover. It rides the **notice strip** (`.omni-notices`) with the
pending-change navigator, because all of them say the same thing, *this
needs a look*: one strip across the column, painted in the gutter's own
ground so a card passes under it, wrapping when the column is narrow. An
open bin takes the strip's full line. On the right lozenge the strip paints no
ground of its own: the lozenge is the ground, and cards run under it. Off it, the
no-anchor bin wears a
`BadgeOrphaned` badge iff any member is orphaned, else the parked `◌`,
and every pill declares its TONE (`neutral` / `error`, published as
`data-omni-bin-tone`) — the no-anchor bin's tone is the strongest state
it holds (task 544). The class is spelled ONCE,
inside the `OmniBinPill` component
(`src/panels/Omni/OmniViewPanel.tsx`), and
a future "N collected X" chip in the cascade should be a second call site
rather than a re-authored pill (the census in `omni-bin-posture.test`
pins the single spelling).

**Where the bins sit (task 421).** An omni bin is an affordance for a fact
with no position (a card that cannot cascade), so it does not live at a
document coordinate. The column publishes a BIN SLOT as the last flex
child of its sticky band frame (`omni-bin-slot.ts`), and the omni view
portals the bin stack into it: the bins stack directly BELOW any docked
band by flex order and stay pinned in the viewport at every scroll
position. The z ladder is stated once there — pinned cascade card 10 <
bins 20 < docked band frame 30, and the bins sit INSIDE the frame when a
band is docked, so the ladder never has to choose between them.

**The bins are the ONE surface for a card with no place in the text (task
544).** One pill per side — **"N unanchored"**, counting orphaned AND
deliberately parked cards together (Gabriel: "no conceptual distinction
between unanchored and unplaced"); the `AnchorState` distinction survives
PER ROW when the pill is expanded (`BadgeOrphaned` beside an orphan, `◌`
beside a parked card). The bin reads the side's WHOLE item list: the "hide
all cards" toggle and the category filter are preferences about the
CASCADE, and an affordance that exists so a card cannot vanish is not
hideable by a layout preference. The pod-header `UnanchoredCardsChip` is
its FALLBACK, listing only the cards whose side has no bin surface (zen, a
collapsed column, the code split, the folded Reader gutters) — the column
PUBLISHES that fact on the edge its slot mounts / unmounts
(`PanelColumn.onBinSurfaceChange`), so one fact is never drawn twice.

**…and the cascade CLEARS the frame.** Sticky chrome floats over the
scrolled cascade pod, so a card anchored to the first paragraphs used to be
painted UNDER the bins (or a docked band). `useInTextPositions` takes a
`CascadeFloor` source (`omni-bin-slot.ts` → `cascadeFloorForBinSlot`): the
frame's occupancy at scroll zero, read once per measure pass beside the pod
rect, held to the reposition hysteresis, and observed by the pass's own
ResizeObserver so an expanded pill or a newly docked band re-floors the
deck. `resolveCascade` binds its forward pass (the pin included) to it; the
first card clears the chrome by exactly the inter-card gap. Never a z-index
nudge, never a constant — a constant lies the moment a band docks above the
bins.

### Motion (task 775)

**Every MOVEMENT opts in; fades do not need to.** A transition or keyframe
that moves something — `transform`, position (`top`/`left`/`inset`), size
(`width`/`height`), margin, or `all` — is written inside
`@media (prefers-reduced-motion: no-preference)`, or with Tailwind's
`motion-safe:` variant (the same query). There is no global `reduce` reset,
so absent the opt-in the motion simply plays for a user who asked the OS not
to see it; with the opt-in, the element snaps. Colour and opacity fades are
not movement and stay unconditional. A LOOPING animation (pulse, ping,
breathe) opts in too; a progress spinner (`animate-spin`) is exempt because
it carries state. An inline `style` transition is out of reach of any media
query, so movement never goes inline — give it a class. Gesture feedback
matters most: the drop bars and the strip drop line re-place on most frames
of a drag. Census: `src/__tests__/reduced-motion-census.test.ts` (both
stylesheets, inline styles, Tailwind tokens; one allowlisted site, the
Button press nudge).

**Every duration reads a named rung (task 1413).** The ladder lives in
globals.css's `--motion-*` block: `instant` 80ms · `quick` 100 · `fast` 120
(the hover utilities' one speed) · `base` 150 · `slide` 180 · `slow` 200 ·
`fade` 250 · `settle` 300, plus `--motion-ease-emphasis`
(`cubic-bezier(0.22, 1, 0.36, 1)`, the omni slide). Spell CSS and inline
strings as `opacity var(--motion-fast) ease`, Tailwind as
`duration-(--motion-base)` — never `0.15s`, `150ms` or `duration-150`. JS
that must agree with a CSS rung (a rAF slide, a WAAPI fade) reads `MOTION_MS`
from `src/lib/motion.ts`, pinned to the CSS values. Easing keywords (`ease`,
`ease-out`) stay spelled; a bezier gets a token. Never name a token
`--ease-*`: Tailwind's theme owns `--ease-out`, and redefining it re-curves
every `ease-out` utility. The one literal kept is the cowork pen's 1.6s
breathe loop (a loop, not a response). Census:
`src/__tests__/motion-token-census.test.ts` (the pin, both stylesheets,
inline strings, Tailwind literals, unknown-rung reads). The ladder was seeded
byte-neutral, so it carries near-duplicates a later taste call may collapse:
`fast`/`base` (120/150), `slide`/`slow` (180/200), and the lift outline's
off-ladder WAAPI 90/360ms in `DragOutlines.tsx` (JS numbers, out of the
census's reach).

## Cards & themes

**A card's kind is a dot.** The header has no band: a 6px dot in the kind's
accent and the kind label, on the card's own ground. Titles stay ink
(`--ink-strong`) in every kind, and nothing else on a card at rest takes the
accent. The grip shares the dot's slot and takes over from it on the card's
hover, so the header doesn't shift; a card that can't lift keeps its dot. The
header controls wear `.card-reveal` and come up on hover, on selection and on
keyboard focus. They stay in the DOM and stay reachable, so the opacity is the
only thing that changes. A card's number or letter is plain text beside the
label ("Footnote 1"). Floats follow: a card float's strip is the card's own
white (`CARD_FLOAT_STRIP`), which is what pop-out continuity asks of a header
with no band.

**A card has no resting edge.** Its identity is shadow and gap. The border is
kept, transparent, so the box never changes size; hover paints it `edge-hover`
and the parked cue paints it dashed. In the omni cascade the default
`omniDimResting` rests a card on `--card-surface`, one step behind the paper,
and hover brings it up to `--surface`.

A theme derives from one token, `accent`: `separatorSelected`, `badgeBg`,
`badgeColor` and `badgeBorder` all come from it via `themeFromAccent()` in
`src/lib/panel-theme.ts`.

**Every value `themeFromAccent()` emits is a solid `#rrggbb`** — never
`rgba()`, never a `color-mix(…, transparent)`. This is the one place the
Tokens section's `color-mix` advice does *not* apply: a theme token can be read
by more than one parent, and a translucent value would render the same thing
two different colors. Alpha still belongs at the
*consumption* site, over the card's own opaque surface — the hover/select
ring's `color-mix(in oklab, var(--link-anchor-color) 50%, transparent)` is
correct. `panel-theme-key-freeze.test.ts` pins the hex format, but only for
the fields in its frozen `REQUIRED_PALETTE_FIELDS` list: a NEW palette field
must be added there in the same commit or it ships unchecked.

### Selection halo (task 1179)

**A selected item wears ONE ring, wherever it is drawn.** The margin marker and
its panel card present the same selection (the store's one `selected
{kind,id}`), so they wear the same picture: `selectionHaloRing(accent)` in
`src/lib/panel-theme.ts` — a 1.5px ring in the marker's own border tint
(`deriveMarkerPalette(accent).border`). `Marginalia` composes it on the marker;
`themedCardStyle(theme, selected)` composes it INLINE on every card root
(docked, floating panel, Omni) between the drop-target ring and the ambient
lift. It is on by default; the `cardOutlineChrome` pref no longer names
selection (it keeps its hover outline and the popped-window ring). A kind-less
row (`theme: null`) has no accent and keeps its neutral selected border alone.
Never hand-spell a `0 0 0 1.5px` ring in TS — `selection-halo-census.test.ts`.

### Selection alignment (task 1179)

**Selecting a card from the document puts the card LEVEL with what was
clicked.** A marker / in-text anchor / footnote / citation click calls the one
door `placeSelectedCard` (`src/components/editor-layout/selected-card-placement.ts`):
the card's top lands at the click's viewport Y, in Omni (an anchor-relative pin)
or in a native list (a scrollTop delta, with transient spacer padding when the
card is near the list's top or bottom). It is the reposition policy's ONE named
exception (`intent: "selection-alignment"`) — a visible, nearby card still
moves, because the pairing is the point. The list slide is a one-shot (180 ms
ease-out, instant under reduced motion or a layout gesture): it releases on
deselect, on the user scrolling the list, on a re-sort/filter, and when the
list hides; document scroll leaves it alone. The document never moves.

**A derived value states the contrast it needs; it never approximates it with
a lightness coordinate.** HSL lightness is hue-blind — `l = 0.40` says nothing
about how bright a color *reads*, and the error is largest exactly where the
palette offers its most saturated hues. So the derivation measures WCAG
relative luminance against the surface a value actually lands on
(`src/lib/color-math.ts`: `contrastRatio`, `inkOn`), and
moves only lightness to reach it, carrying hue and saturation through:
**text ink** (`badgeColor` = the marginalia glyph — one `accentInk` per accent,
not two per-surface inks) clears **4.5:1** against the *darkest* surface it can
land on. These are normal-size text; no large-text exemption applies.

The ink is the accent, darkened only as far as legibility requires — a
genuinely dark accent is its own ink. **No per-kind exceptions**: a hand-tuned
escape is only ever right for the shipped hex, and the palette is the one thing
a user retints. Both tables (`DEFAULT_PANEL_COLORS` and the `PICKER_SWATCHES`
grid the picker offers) are pinned by `panel-theme-contrast.test.ts`, which
measures with its own WCAG implementation rather than the one it guards — so a
preset can no longer be added by eye. Palettes are memoized by accent and
frozen: a palette is a value, not a scratch object.

**The picker's grid is DERIVED, not curated** (task 494): `PICKER_SWATCHES` is
the hand-authored `PRESET_COLORS` palette PLUS every shipped default the palette
does not already carry, appended. The picker marks a swatch active by exact-hex
equality against the panel's current colour and short-circuits a click on the
panel's own default back to `clearPanelColor` — both silently inert for a
default the grid does not contain, which is what left `highlight`, `todo` and
`example` opening at their own colour with no active swatch and (the reset row
being gated on `isOverridden`) nothing in the popover naming the current colour
at all. So: **a hand-written hex that restates a `DEFAULT_PANEL_COLORS` value is
either DERIVED from it or PINNED to it.** The one place a literal is unavoidable
is `globals.css` — CSS cannot import TS — so the ~20
`var(--link-anchor-accent-<token>, #rrggbb)` pre-mount fallbacks and the two
`.linked-anchor` amber fallbacks are pinned instead, by
`in-text-anchor-accents.test.ts`.

**Theme families are a code fact** (task 824): `PANEL_THEME_FAMILIES` in
`src/lib/panel-theme.ts` assigns every `PanelThemeKey` to exactly one family,
and `panel-theme-families.test.ts` pins both that partition and this list —
a name here that is not a key fails CI. Accents live ONLY in
`panel-theme.defaults.json`; don't restate hexes here.

- **Anchored to text:** `footnote`, `citation`, `bib`, `highlight`,
  `example`.
- **Editorial:** `revision`, `report`, `aiRequest`.
- **Workflow:** `note`, `archive`, `todo`, `cut`.
- **System:** `error`.

`cut`, `footnote`, and `error` share the rust accent. Where they can meet in
one list — Search is the live mixed surface — the colour is not the cue: every
row that wears a kind's accent also renders its **scope label** (Search's
`showScopeLabel` is derived from "the row has a kind"), and elsewhere the
margin icon distinguishes them. Don't give each its own warm red.

A card renders via `<PanelCard theme={…} selected={…}>`. The frame
(border, header strip, separator, body, popout, trash) is identical
across themes; only the colors differ. **Every card has a theme.** A
card without a theme is a bug.

**No theme is neutral.** A list whose rows POINT AT other kinds — search
results being the live case — resolves the theme **per row from the row's
source kind**, never by picking one existing theme as a stand-in. The 2026
migration tried `comment` as a pseudo-neutral and hit the dead end: none of
footnote/note/archive/todo/bib/citation/aiRequest/cut/example reads as
neutral, and a borrowed theme silently asserts a kind the row isn't. The
worked example is `SCOPE_TO_CARD_THEME` (`src/lib/search-sources.ts`), the
SSOT that `SearchPanel` feeds to `useCardTheme` per result and from which
the rest-state accent is derived rather than differentiated in parallel; two
guards pin it (`scope-color-theme.test.ts`,
`card-theme-override-guardrail.test.ts`). A row that points at NO kind (a
main-text hit) maps to `null`, and `useCardTheme(null)` /
`themedCardStyle(null, …)` render it neutral — transparent accent, the
`--edge-strong` ink edge when selected — rather than wearing any theme
(task 824 retired the `mainText: "revision"` stand-in). This is about *pointing*, not
provenance: `ArchiveCard`'s one `useCardTheme("archive")` over cards that
came from many panels is correct, because `archive` is the row's own kind.

**One card-frame door.** Every card root takes its frame — class, the
`.focus-outline` focus member, the inline lift/selection style, the kind
colour var, and the `data-card` frame marker — from `cardFrameProps` /
`cardFrameClass` + `cardFrameStyle` (`panel-primitives.tsx`); a lighter
surface than `PanelCard` (the Search result row) spreads `cardFrameProps`
rather than re-assembling the frame, which is how a Tabbed-to hit once wore
the UA ring (task 1367, `cardframe-door-census.test.tsx`). Frame CHROME keys
on `[data-card]`; card IDENTITY (`data-card-key`) is PanelCard's alone, so a
hit never answers the hover bridge / reconciler as its source card. The
door's `accentStripe` option — a 3px left kind stripe — is for a MIXED-kind
list only (Search: neighbouring rows are different kinds); a single-kind
panel names its kind by being that panel, and a kind-less row passes
`transparent` (no stripe).

**No bespoke card headers.** Pass `kind` (+ `kindLabelOverride` when the
registry label differs from the card's overline, e.g. `bib` →
"Bibliography item") so PanelCard renders the ONE unified header —
`[drag] OVERLINE [headerTrailing] [drop?] [jump?/X?]` — and thread small
per-card controls (jump target, occurrence counter, "Add") through the
narrow `headerTrailing` slot, multi-line meta (library chips / status) as
a body meta row, and popout/close through `onTogglePopout`. Never
hand-roll a header `<div>` or an absolute top-right control cluster inside
a PanelCard (the shape `BibEntryCard` carried until task 055, the last
offender). A stacked bespoke header competes with the title for width and
drifts from the standard chrome.

**A block kind is NAMED once, too.** `TEXT_OBJECT_REGISTRY[kind].label` names
a text-object kind on every surface — the float header, the grab-handle
confirm, the source pod's hints and trash button, the float's "Source … deleted"
strip — read in a sentence through `kindNoun(kind)` (sentence-case folded,
cased names like "LaTeX" kept). No per-surface table restates it (task 1694
retired the pod configs' `kindLabel` and float-sync's `KIND_LABEL`).

**A card type is NAMED once, and structural twins share the name.**
`CARD_REGISTRY[kind].label` is the SSOT for four user-visible surfaces at
once — the card overline, the kind-chevron option, the panel's +Add entry,
and the morph-confirm verb ("Make it a Revision") — so a kind's type name
is never re-typed as a literal anywhere, including a card body's
`placeholder` — a card body reads `cardBodyPlaceholder(kind)`, which
derives `` `${label} text…` `` and honours a registry-declared
`bodyPlaceholder` where the body is not "the kind's text" (a report
request's question, a task's notes; task 825), never a literal like
`"Request text…"`. And where two panels host *structurally identical*
twin families — Revisions and Cutter each have a comment kind and a
suggestion kind with the same morph shape, lifecycle and content facets —
the pair presents ONE vocabulary: both comment sides read "Request", both
suggestion sides read "Revision" (task 304; before it the cutter twin read
"Suggestion", so the same operation was named the domain noun on one panel
and the speech-act on the other). Two guards, deliberately blind to
different halves: `twin-vocabulary-parity.test.ts` derives twin-ness from
the registry's own structural facets and requires the labels to agree;
`add-menu-labels-from-registry.test.ts` forbids any add-menu or
placeholder literal that restates a registry label.

Card chrome colors come from theme tokens (`theme.accent`,
`theme.badgeColor`, …), never raw Tailwind palette literals
(`text-sky-500`). This holds for the system themes too (`aiRequest`,
`error` — non-overridable, but they ride the same accent→palette
derivation). A literal that happens to match the accent today will
silently drift when the palette doesn't. Deliberate non-theme
constants (e.g. the `info` severity steel in `ErrorCard`) get a
comment saying why they're exempt.

**A per-kind color table is the theme, or it is a second theme.** This binds any
surface that colors BY KIND, not just cards — chips, dots, pills, connectors.
State the kind's `PanelThemeKey` (read off `CARD_REGISTRY[kind].themeKey`, so a
re-theme in the registry propagates) and derive the paint where it is painted
(`useCardTheme` / `usePanelCardPalette`). Whether a user override may reach the
surface is then not a decision the surface makes — `SYSTEM_THEME_KEYS` answers it
per key, the same answer every other surface of that kind gets. The AI-request
inbox was the counter-example (task 178): a private `chipBg`/`chipFg` table that
agreed with no panel theme and painted the **Todo** chip the **Note** accent
exactly, so the inbox contradicted the margin. A request kind with no card of its
own (`bib-*`, `revision-*`) names the family it belongs to; its sub-kind is
carried by the LABEL, which distinguishes better than an unrelated hue. And where
a display kind is coarser than the data (one "Suggestion" chip over the cutter
and revision families), the surface resolves the exact kind per row rather than
picking one family's accent for both — the same "no theme is neutral" rule as
search results, one size down. CI: `card-theme-override-guardrail.test.ts`
(second law) fails any `Record<…Kind, …>` carrying a color literal.

**A kind's color never gets PERSISTED into the document.** Every in-text
surface of a card kind — the active ring, the Mode-A paragraph rail, the
persistent highlight band — resolves from the `--link-anchor-accent-<token>`
`:root` vars `EditorLayout` stamps from the live theme (`IN_TEXT_ANCHOR_ACCENTS`,
the #27 invariant: an anchor's color derives from the SAME accent source as its
card outline). Where a paint channel rides a **document attribute** rather than
a selector — today the `linkedAnchor` mark's `tintColor` — the attribute carries
an **accent sentinel** (`accent:<token>`, from `accentTintForToken`) that one
static CSS rule resolves to that var, never a resolved hex. A hex there freezes
theme state into the user's prose: the highlight band shipped `"#fbbf24"`, copied
out of `DEFAULT_PANEL_COLORS.highlight` and frozen, so overriding the Highlight
panel color repainted the card, the float and the ring and left the band — a
highlight's entire in-text identity — amber forever, on existing *and* new
highlights, with no state that could fix it (task 174). Reserve a literal for a
genuinely per-instance hue (the light-blue pending-AI bands), where there is no
theme to follow. The sentinel also costs nothing at runtime: the override
repaints live, with no re-stamp pass and no doc walk on a color change.

Selection: the card wears the selection halo and any inner rule flips to
`theme.separatorSelected`. Elevation does NOT change on selection —
the card keeps its `--card-shadow-ambient` (`themedCardStyle`), since
elevation is a property of the tier, never of a state. The body never
tints. A card's header has no rule under it; every inner rule a card body
draws renders through ONE `CardSeparator`
(`panel-primitives.tsx`), keyed on the same halo the card hands PanelCard as
`selected` (never the host's `isSelected` alone); `card-separator-census.test.ts`
pins that no card body re-spells it (task 969).

Hover (not selected): only the border changes (`edge-hover` →
`edge-strong`). The header and body don't react.

### Expanded card body: half-pane cap, own scroll (task 1424)

An EXPANDED card body opens to at most **half the pane's visible scrollport**
(`min(50vh, var(--scroll-viewport-h) × 0.5)`) and scrolls the rest internally,
with `overscroll-behavior: contain` so a wheel at its end doesn't chain into the
document. One token: `cardBodyScroll(isPoppedOut)` in `panel-primitives.tsx`
(`.card-body-scroll` in globals.css; popped-out cards fill their window
instead). Every expanded body — EditableCard (note, report, footnote, archive,
…), Todo, Highlight, Suggestion, Citation, BibEntryCard — takes it; never
hand-roll a `maxHeight`. The editor inside never scrolls the document
(`scrollWithinOwnBox`, see the refocus-is-not-navigation law).

**The cap also FITS the card on screen (task 1683).** Half a pane is the upper
bound; the body is further shortened to the room left between its top and the
bottom of its viewport (minus the card's footer and a 12px margin), so a card
expanded low on screen ends above the window edge and scrolls internally. A
120px floor keeps a card at the very bottom readable. The room is measured by
`cardBodyRoomRef` (`src/lib/card-body-room.ts`) — attach `ref={cardBodyRoomRef}`
beside every `cardBodyScroll(isPoppedOut)`; it measures at expand and on
resize settle, never per scroll frame. Shrink, don't lift: the card stays at
its anchor.

### Card header interaction (ratified 2026-06-11)

The docked unified header is a two-gesture surface — **click = toggle
expansion + select** (never jump, never open a panel), **drag = lift to
pop out** (the ONLY pop-out path; there is no chevron and no docked
pop-out button). The body click keeps the select+expand+jump contract.
Threading: `useAnchoredCard().onHeaderActivate` → `PanelCard`
(`onHeaderActivate`); panel-local stores (Errors) compose their own
select+toggle. The header carries the disclosure a11y (role="button",
Enter/Space, `aria-expanded`, and a STABLE name — the card's kind label,
"Note card" — so `aria-expanded` alone says open or closed; see "A
disclosure's name is its subject"). Cards whose body is pinned open (e.g. a draft citation)
downgrade the header click to **select-only** — toggling a pinned-open
body would be a silent no-op — and pass `headerDisclosure={false}` so
the a11y drops `aria-expanded` and labels the header "Select card"
(`CitationCard`'s `isDraft` branch is the precedent). Cursor:
`cursor-default` on the header; the grab hint lives on the dots glyph
(`CardDragHandle`, `cursor-grab`). A completed lift swallows its
trailing click (suppress-click ref) so it can't also toggle. Tab focus
on the header itself is inert — Enter/Space are the sole keyboard activation.

**Content interaction selects (task 1357).** A pointer-down or focus inside
one of a card's content FIELDS (body editor, title input, textarea, select)
selects the card — the halo a header click gives — and nothing else: no
expand toggle, no jump, no editor scroll (`placement: "none"`), a no-op when
already selected. Stated ONCE: `PanelCard`'s root capture phase fires
`onSelectOnly` (from `useAnchoredCardShell`'s bundle — or, for a card that
renders `<PanelCard>` without the shell, its own pure-select handler, e.g. the
bib card's `onSelect`, task 1410) when `isCardContentField` matches, so a
field's `stopPropagation` can't swallow it and no card component keeps its own
copy (census: `card-content-selects-census.test.tsx`, whose population is every
`<PanelCard` render site in `src/`, not a directory). Non-field targets (body padding, a
collapsed summary, a read-only body) stay on the body-click contract.

**The grip paints iff the lift can land (task 277).** The dots glyph is
the *only* visual promise the drag-lift makes, so it is not universal
chrome: `PanelCard` derives ONE `canLift` answer — a `cardKey` is
threaded, the card isn't already floating or the docked residue of a
float, `isPoppable(kind)` (the registry SSOT), and some pop-out door is
reachable — and both the grip's paint and the gesture read it. A card
that can't lift simply starts at its badge; **a dead grab cursor is
worse than a missing one**, and it reads as a bug in the drag rather
than as a state of the card. Two surfaces were making that promise
falsely for months: every `ErrorCard` (`error` is the ratified
non-poppable kind) and `OrphanedFootnoteCard` (no `cardKey` — its float
builder has no orphan source to resolve, ratified 2026-08-08). Same rule
as the pop-out button's own retirement and the jump chevron's
`canJump` gate: a control that claims to work and then refuses is worse
than one that stays quiet. Contract:
`components/__tests__/card-lift-affordance.test.tsx` — grip present ⇔ a
real drag pops out, per configuration, plus a census that the glyph has
exactly one render site and it asks.

**The same rule on the card ROOT (task 825).** A card root that is
HTML5-draggable (the cross-editor anchor drag) wears the grab cursor, and
`PanelCard` derives it from the `draggable` it is handed
(`withDragCursor`) — no kind passes `cursor-grab` through
`extraCardClass`. A draggable root wears the grab pair INSTEAD of any
caller `cursor-*` (two cursor utilities resolve by stylesheet order, not
intent); a root that is not draggable NOW — a draft citation, a focused
editable body — wears none. Census:
`components/__tests__/card-chrome-shell-census.test.ts`, which also pins
the other chrome a kind used to hand-spell: mono via `.card-mono`, the
AI-request row via `EditableCard`'s `aiRequest` prop / `AiRequestRow`
(one placement, directly under the body), the empty-body placeholder via
`cardBodyPlaceholder(kind)`, and the bib card's pending-request amber via
the `amber-attention` tokens.

**The same rule on the float body (task 1452).** A `FloatingPanel`'s body
wrapper (`data-float-drag-surface`) drags the WINDOW on press — except over
any `WINDOW_DRAG_BLOCK_SELECTOR` descendant (the interactive controls +
`[data-card]`), where the press belongs to the control or lifts the card. The
grab hand is therefore not an inline style over the whole body: `globals.css`
paints `grab` on the surface and lifts it to `auto` under a `:where()` list
that IS that selector, in `@layer components` so any control's own cursor
utility still wins. The hand shows exactly where a window drag starts. Pinned
by `components/__tests__/float-drag-cursor-parity.test.tsx` (list equality +
per-target press/cursor parity).

**The same rule in CSS: the in-text atom grab (task 524).** The four
inline atoms (footnote marker, citation, `\ref`, inline math) upgrade
their base `cursor: pointer` to `grab` — but only under
`.ProseMirror[data-atoms-graspable="true"]`, an attribute `InlineAtomGrab`
stamps from the very predicate it gates its mousedown on. So the pointer
promises a drag exactly where the gesture will take one. Every read-only
surface (a collab non-pen-holder, a non-active keep-alive pane, the
Library Reader, a live cowork-pen hold) falls back to `pointer`, which is
the honest answer there — a click still opens the atom's Card — and a
surface that never mounts the plugin at all (`RichTextField` card bodies)
never carries the attribute. **Do not re-derive that scope from
`contenteditable`**: the main editor pins it `"true"` whatever the
user-facing state, so it would exempt the very surface the rule is for.
Contract: `lib/tiptap/__tests__/atom-grab-affordance.test.ts`.

### The drop button (re-anchor) — header control

Every card that has a text anchor carries a **drop button**: a
double-chevron-down "drop here" glyph (`DropChevrons` —
`src/components/icons/`, two stacked lucide `ChevronsDown` polylines,
sized to match `CardJumpChevron`). **Grabbing it (mousedown-drag)
enters drop-mode** to anchor or re-anchor the card into the prose at a
target position — the card cousin of the in-text atom grab and the
lifted-overlay grab handle (all three share `beginCardDropGesture`,
`src/components/drop-mode/card-drop-gesture.ts`). It is the **rightmost
header control on a docked card**, and sits **left of the X** when the
card is popped out (the jump chevron + X render only there). Gated on
the static `isDroppable(kind)` registry facet — so it appears on every
droppable kind (note, footnote, citation, todo, archive, the
comment/suggestion/report families) and is absent on `bib` / `ai` /
`error` / `example`. The glyph component is domain-neutral (no card or
drop-mode imports) so the float chrome and the margin pin reuse the
same mark. Press isolation builds on `CardJumpChevron`'s (real
`<button draggable=false>`, mousedown `stopPropagation`, `dragstart`
swallowed) so it never co-fires the header drag-lift or the card-root
anchor drag — but it goes **intentionally beyond** the jump chevron by
ALSO calling `preventDefault()` on mousedown. This is a press-**drag**,
not a click: the `preventDefault` suppresses native focus + stray
text-selection during the drag and trips the header wrapper's
`if (e.defaultPrevented) return` lift-guard. That `preventDefault` is
load-bearing — do not "align" it back to `CardJumpChevron` by removing
it. A non-primary (right/middle) press is guarded out at the top of the
handler (`if (e.button !== 0) return`) so it passes through with its
native behavior intact. Inline kinds disable the button (40% opacity,
not-allowed) while the card is an empty/keyless draft — there is no atom
to anchor yet; that disabled button keeps pointer events (inline, against
`.iconbtn-*[disabled]`'s `pointer-events: none`) so its "Add a citation
key to anchor" hint still shows. **The popped float renders the SAME two
components** (`FloatChrome` → `CardJumpChevron` / `CardDropButton`, with
`onPress` for the text-object lift and `inert` for the lift ghost) — one
box (`iconbtn-xs`), one hover, docked or floating (task 826).

**Same glyph, domain-dispatched gesture core (text-object floats).** The
drop button is now on **popped-out text-object floats too** (not just
cards): a paragraph/heading/list/etc. float carries the same
`DropChevrons` left of its X, and pressing it drops the block **back into
the prose** (move-and-close). Because the glyph is domain-neutral, the
DISPATCH lives one level up at the float host (`FloatWindow.onDropPress`),
not in the button: a **card** float's press still routes to
`beginCardDropGesture` (the byte-unchanged card path), while a
**text-object** float's press drives the **lifted-overlay ghost** via
`LiftHost.beginLift({terminalPolicy:"float"})` — the same lift core the
in-editor grab handle uses (`terminalPolicy:"grab"`). The convention:
**one drop-glyph, gated on the float's static `canDrop` facet; the
gesture it arms is chosen by the float's domain at the host, so the
chrome stays domain-blind.** The text-object terminal policy is
ghost-only (no popout — the float is already open; outside-content
release cancels).

### Unanchored / parked card rest-state (twin SSOT)

A card whose atom was deliberately spliced out and **not** re-inserted —
an unanchored **citation** or **footnote** ref (archive → unarchive
round-trip; `CitationRef.unanchored` / `FootnoteRef.unanchored`) — sits
in its panel wearing a **neutral "drag to anchor" cue**: a **dashed
border + reduced opacity**, plus a hover `title` ("Unanchored <noun> —
drag into the editor to anchor it"). This is **not** an error affordance
— it is deliberately distinct from the `orphaned` ERROR state, whose card
keeps its faded `BadgeOrphaned` "no anchor" dot. The omni layer draws
the same line where it matters (task 422, renegotiated by task 544): the
builders resolve a parked footnote to the neutral `free` state, not
`orphaned` (`Footnotes/omni.tsx`), and the gutter's ONE **"N unanchored"**
bin keeps the distinction PER ROW — `BadgeOrphaned` beside an orphan, the
dashed-circle `◌` beside a parked card — while the pill itself counts both
and wears the strongest state it holds (error tone iff any member is
orphaned). 422 had split the surface into two pills ("N unanchored" +
"N unplaced") so a parked card was not announced as an error; Gabriel
ruled the two-pill split a distinction without a difference for the user
("cards with no place in the text"), so the pill merged and the cue moved
to the rows. The parked cue on the docked card is that same intent made
visible.

**Parked with its passage (task 1195).** A third neutral member of the bin:
a card whose TEXT is archived (its anchors went dormant with an archived
passage) but which the user unarchived on its own. `AnchorState` `parked`,
the same dashed `◌` as a parked ref, never `BadgeOrphaned` — it has a place
in the text, the place is just in the archive, and it re-attaches when the
passage is restored. Its card says so in the **archive-relation row**.

**The archive-relation row** (task 1195) is a small muted line under the
card body — `text-[11px]`, `--muted` — holding **chips** (`rounded-sm`,
1px `--border`, `hover-on-light`): on an Archive card, "Archived with this
passage: N <kind nouns>" then one chip per travelled card (registry `label`
+ title); on a travelled card, the SAME "Archived with this passage" (or the
parked re-attach sentence) then one chip holding the passage's bare title, in
both states (task 1581: one spelling, `ARCHIVED_WITH_PASSAGE_COPY`). Kind
nouns come from `cardKindNoun` (`panel-registry.ts`, the one pluralizer),
never hand-typed; where two PRESENT kinds share a label ("Request",
"Revision"), both the summary noun and the chip label are qualified by the
hosting panel ("1 Revisions request, 1 Cutter request"). It is a SHELL slot
(`archiveRelation`, supplied by `useAnchoredCardShell`) — a kind never opts
in, so every kind that can travel shows it.

**Vocabulary.** "Unanchored" is the ONE word for a card with no place in
the text, wherever it is a pill or chip label — orphaned or parked alike.
"Unplaced" is retired from the omni surface (task 544). (The docked card's
hover title still says "Unanchored <noun> — drag into the editor to anchor
it", which now agrees with the pill.)

**The cue is ONE prop, and it carries the mechanism** (task 316):
`unanchored={{ kind, cardKey, canAnchor }}` on `EditableCard` /
`PanelCard`. `UNANCHORED_CARD_CLASS` is module-private and
`unanchoredCardTitle` is the copy SSOT — a card cannot paint the parked
look without declaring the `cardKey` that renders its re-anchor drop
button and arms its header lift. That coupling is the whole point: the
cue used to be a class + a title spread onto separate props while the key
was a third, unrelated one, and `UnanchoredFootnoteCard` threaded the
first two and not the third — so it wore the full "drag into the editor
to anchor it" chrome, in the docked panel AND in omni, with no way to do
it. **A promise and its mechanism are one declaration**; a new
"parked, re-placeable" kind inherits both by using the prop. (`kind` is
`InlineAtomCardKind` — the kinds whose atom a drop can rebuild — so
"may wear the cue" and "can be put back" are the same fact.)

`canAnchor` is required and splits the two questions the cue answers: the
**look** is on for any parked card (a card that cannot anchor is the most
parked of all), while the **promise** is withheld unless the gesture
would actually succeed. A footnote always can (its body is the atom's only
attr); a citation cannot while it is keyless or still a draft record.

## The tool gutter: text on the manila (task 1440)

Under the default cards-right / tools-left layout, the LEFT gutter is not a
panel and wears none of the panel vocabulary below: **no pod, no card frame,
no shadow, no border** — its tools and lists are written straight onto the
manila (`--background`). Its one raised layer is each half's icon row, a lozenge
(`.gutter-lozenge`, the one rule both gutters' icon rows wear: `--gutter-lozenge-bg`
with `--gutter-lozenge-shadow`, a firmer 1px ring composed over the resting step,
`--gutter-lozenge-h` tall), so the controls read as chrome and each half starts
where a lozenge does. Headings are one voice in both halves: 12px/600 sentence case,
`--foreground`; rows are the UI sans at
`text-sm` (the Outline's voice), two-line clamped, `--muted` when settled (a
done to-do, an applied change), accent ink + 600 when their card is the selected
one. A numbered list HANGS its markers: the list is a grid whose rows are
`display: contents` (`.tool-gutter-rows[data-marked]`), so every marker — a
footnote number, an example's `(n)`, a to-do's checkbox — sits in one shared
column and the text edge is the tab stop after it. The only hover FILL is
`.hover-on-light` on the fold headings; a row hovers by ink and underline. A
tool body (Outline / Search / Word count) keeps its own layout but its boxed
rows lie flat (`.tool-gutter-tool` overrides, keyed on SEMANTIC hooks only —
`[data-card]`, `[data-tool-box]`, `.panel-header` — never on a utility class's
spelling; `gutter-flatten-guardrail.test.ts`). **There is no strip:** both
gutters run to the window edge, the collapse toggle leads the left gutter's
tools lozenge and closes the right gutter's own lozenge, which sticks over the
cards (`.gutter-side-head`). In the main editor a collapse keeps the gutter's width and hides only what is
in it: the lozenge stays with its toggle, and the text card never moves
(`collapseKeepsGutterWidth`). In the Library Reader a collapse still reclaims the
space, and the collapsed side keeps only the bare toggle as its one piece of chrome. The cards' notices (the pending-change navigator and the
anchor button) share that lozenge, left of the toggle; the first card starts
directly under it, and cards then run under it with no fade, ending at its top
edge: the sand above the lozenge is opaque. Generalisable rule: **a list of what is IN the paper reads
as text; a thing you can open and edit reads as a card** — and the cards are on
the right.

**Reading lists: sans rows, serif cards, rendered snippets** (Gabriel,
2026-11-08). The footnotes, bibliography and examples lists are read, not just
scanned. Two rules hold in every one of them:

- **A row is sans; an open card is serif.** The row speaks the gutter's UI sans
  at `text-sm`; when it opens it becomes the kind's own card, in place, on panel
  paper (`--pod-panel`, `--card-shadow-ambient`), and its editable body takes
  the paper's serif — the face the text will print in. So serif means "this is
  the paper's text", and sans means "this is the list about it".
- **A snippet is rendered, never raw.** Citations read as their display text,
  `\ref` as the number its label has now, math through KaTeX, emphasis as
  italics — through the static borrowed renderer (`StaticBorrowedText`), in the
  row's sans, clamped to a few lines. A bare `\command` or a `$…$` in a row is a
  bug. Plain text is only the renderer's own refusal fallback.

A reference in the bibliography list is set the way it will print (surname
bold, initials, year, the title italic for a book or quoted for an article, then
the venue) with a hanging indent.

## Panels

Sidebar pod with a locked-height header (`--header-h: 26px` — the lock is
real: [src/__tests__/token-contract.test.ts](__tests__/token-contract.test.ts)
fails if this prose and `globals.css` disagree). Header
slots, in order: title + count, after-title tool, add button, extras, the ⋮
menu, close X. Order is fixed even when slots are absent. The × exists only in
a docked pod, whose `PanelChromeProvider` supplies it: a tool in the tool gutter
is closed by its own button in the tools row, so it has none. There a tool's
title sits at the left edge, in the same voice as a list's name in the lower
half, and its controls sit at the right.
(AI requests are per-**card** — the `AiRequestCheckbox` — not a panel-header
slot.)

Panel pods are **borderless warm sheets**: `--pod-panel` fill, a larger
`--panel-radius` (12px, the same sheet tier as the editor pod), and the
**same ambient shadow as cards** (`--card-shadow-ambient`); **no border**
(`--panel-border: none`). The **header shares the body fill**
(`--pod-panel`) with **no divider** — header and body read as one
continuous sheet. Separation between stacked pods comes from the cream
`--pod-gap` gutter + each sheet's shadow — not a border. Don't add
backdrops, glows, gradients, a border, or a header divider.

**The one sanctioned header divider: Outline.** `OutlinePanel` passes a
1px inset hairline (`mx-3 h-px bg-[var(--border)]`) as its `panelExtras`.
It is deliberate (a 2026-06-22 polish request, the day after the seamless
rule landed), not drift: Outline's `variant="raw"` body is a dense tree
that scrolls flush under the header with no card gutter, so without a
line its first row butts straight against the title. Other `raw` panels
(Search, Errors) open on a search field / padded list and don't need one.

**Header-extras strips have ONE spelling** (task 2026-12-09-1756). A full-width
row in a panel's `panelExtras` slot — a filter input, a search row, a
goal/tracker row, a status line — is not the header divider above; it is a
strip, and it takes `PANEL.headerStrip` (`px-3 border-b border-edge-subtle`,
owned by `src/components/panel-header-strip.ts`) plus its own vertical padding
(`py-2` input row, `py-1.5` status row). Never hand-spell the rule with
`--border-light` / `--border` — `panel-header-strip-census.test.ts` fails it.
The header's own controls are all ordinary `iconbtn-sm` buttons — Add
included; no header control has a colored category hover. Don't copy the
divider to another panel; a new case earns its own entry here.

### The seam — separation by elevation, never by a field moat

> **Where a raised pod's edge meets a layer BEHIND it — the omni card lane
> under a docked band, cards passing the scrollport edge — the separation is
> the pod's own shadow plus a thin canvas SEAM. Never a wide field-colored
> band. The seam is `--pod-seam`, stated once in `globals.css`, and its width
> is DERIVED from the shadow it has to hold, not chosen.**

This is the "giant moat" class (task 329). It is not a spacing preference; it
is what separation *means* here. The desk is opaque, so a band of it between
two layers reads as distance across a plane — the pod and the cards look like
neighbours on the same surface with a gulf between them. A shadow reads as
distance along the view axis, which is the actual relationship: the lane is
*beneath* the pod, and a card sliding under a pod edge should be occluded by
paper, not dissolved into fog.

Three properties of the rule are load-bearing, and each is a way the value
drifted before it had an owner:

- **The width is derived.** `--pod-seam` is the greatest downward reach of the
  pod's own `--card-shadow-ambient` (offset 1 + blur 3 ⇒ 2.5px), rounded up to
  4. Narrower and the shadow smears onto the card below as a smudge; wider and
  it is the moat again. If the shadow tier changes, re-derive it — the token's
  comment says so, and that is the only place the arithmetic lives.
- **One question per token.** `--pod-gap` (10px) is the *gutter*: the resize
  strip's width, a pod's inset from its column edge, the desk between two
  stacked sheets. `--pod-seam` is *canvas over a lower layer*. Those coincided
  at 10px for a year, which is exactly why three separate painters could each
  spell the seam differently — `--pod-gap` at the band bottom, a hard-coded
  `10` fade under it, a hard-coded `10 + 14` gradient at the column edge — and
  why the two that overlap (a docked pod whose bottom edge sits near the
  column bottom) **summed to ~44px**, eleven times the deck's own 4px
  `MIN_GAP`. A stacking bug is what un-owned values look like.
- **Hit area ≠ painted band, and the area that counts is the REACHABLE one.**
  The seam below the last docked band is also that band's only resize handle,
  so thinning the paint must not thin the grab. Its grab is deliberately
  biased downward (`drag-gap-grab-end`, the shared `--gutter-grab` — see
  "Resize gutters"): the pod sits directly above at z-1001 and swallows any
  upward reach whole, so the whole grab hangs below the edge and the reachable
  target IS the token. Measuring the nominal box instead is how this once
  shipped a 14 → 12 grab for an hour with a green suite. A gesture never pays
  for a look.

A **fade** is not a seam and does not get the token: the ramp at the
scrollport edge exists so a card dissolves rather than hard-clips where the
scroll ends, and it stays a stated constant beside the seam it follows. But a
fade over a card that nothing is clipping is just a thinner moat — the veil
that used to sit under a lone docked band was deleted, not shortened.

Every clause here is pinned by
[src/components/editor-layout/\_\_tests\_\_/pod-seam-contract.test.ts](components/editor-layout/__tests__/pod-seam-contract.test.ts):
the derivation against the live shadow token, the census that no seam site
re-spells the value, and the grab-target floor.

Body is a scrollable list with `space-y-2` between cards. No `border-b`
between cards.

**Empty states are COPY, not chrome.** Every panel's empty body paints from
the one shared class — `PANEL.empty`
(`p-6 text-center text-sm text-[var(--muted)]`, `panel-primitives.tsx`) —
usually through the `emptyState` slot of `CardListPanel`, and directly where
a panel renders its own body (Outline, Search). No panel hand-rolls that
class string, and none adds an icon, a title/description tier, or an example
card: there is no `EmptyState` component, by design, because what carries
the weight here is the sentence.

**Empty states name what's missing; they do not explain how to make it.**
A genuinely empty panel reads *"No examples yet."* and stops — no *"Type
`\ex` in the editor, or pick Example from the ⚡ menu"*, no *"Click + to add
one"*, no *"Edit or compile to …"*. Gabriel, twice, of exactly that clause:
*"don't need explainer text in general"* (task 1681). The same rule is the
default for every standing line of panel chrome: copy that tells a user how to drive the app is
explainer text, and Virgil does not paint it. The only units that may carry a
way forward answer a state the USER chose rather than an absence — a search
with no query yet (*"Type to search your document."*), or a view that hid
every card (*"Switch to View Active in the ⋮ menu."*, below) — and each is a
named exemption in the contract, with its reason.

**The card registry owns the NOUN.** It is `panelEmptySentence(panelKind)`
([panel-registry.ts](panels/panel-registry.ts)), built from the labels of the
kinds the panel hosts — the same labels its "+" menu offers — so Cutter reads
*"No requests or revisions yet."*, never a pair of nouns its menu does not
know (task 1526). Archive, Errors and Bibliography keep hand copy, named in
the contract's exemptions with the reason. A panel supplies
`{panelEmptySentence("examples")}` and nothing more. (From task 727 to task
1681 a derived *"Type … or pick …"* clause, `CreationHint`, followed the noun
— a projection of `VIRGIL_ACTION_REGISTRY` written after three hand-written
how-tos outlived the controls they named. It made the sentence true; it was
retired because the sentence should not exist. The lesson survives in the
contract's vocabulary: an empty state that names a toolbar, a glyph, a
dropdown, a button, a `\command` or a "+" fails.)

**A panel's `emptyState` is its GENUINELY-empty copy, and nothing else.** An
archivable card panel is looked at through a per-panel *View Active / View
Archives / View All* filter, and a filter is what usually empties the body —
so the empty state answers that too, from ONE place, and no panel authors a
second string. `CardListPanel` holds both sets (the raw `items` and the
`visibleItems` the filter left), so it picks: with something filtered out it
renders the shared view-aware state
([`ArchiveViewEmptyState`](panels/_shared/ArchiveViewEmptyState.tsx), chosen by
the pure `resolveArchiveEmptyReason` in `card-archive-view.tsx`), and otherwise
the panel's own sentence. A ninth archivable panel inherits this by shipping.

Two rules that copy obeys, because they are what made the pre-478 sentence
wrong rather than merely terse. It **names the VIEW, not the panel** — *"Nothing
archived yet. Switch to View Active in the ⋮ menu."*, with the hidden count
beside it, because *"No tasks yet"* over twelve live cards reads as loss. And it
**never instructs an action the current view would hide**: the way forward is
the way OUT of the view. The same rule reaches the mechanism, not just the
prose — pressing "+" in the Archives view leaves that view, so the created card
is not born invisible.

The mode is **persistent chrome, not a checkmark in an open menu.** While a card
panel is under a non-default view its header carries the view's name beside the
count (`.panel-header-view` — *"NOTES ARCHIVES 0"*), and that label
un-suppresses a ZERO count: with a filter on, 0 is the fact, and hiding it is
exactly what made an archives-view header identical to an empty panel's. The
default view's header is unchanged. Task 478.

Every clause above is pinned by
[src/__tests__/panel-empty-state-contract.test.ts](__tests__/panel-empty-state-contract.test.ts):
the class string, the no-second-speller census (both silos), the routing, the
NO-EXPLAINER copy contract at every empty state (no second sentence, no
imperative, no "to add one", no named control — each user-chosen-state
exemption named with its reason), and the
*absence* of the richer composition. Non-panel surfaces that
carry their own tone — the omni rail's filter line, the font and bib picker
menus, the AI window — are the census's named exceptions, not panel bodies.
Build the richer empty state and that last leg fails, which is the intended
failure: update this paragraph in the same commit.

A **richer** empty state — icon, typographic tiering, an example card — is
not shipped and is not specified here; it sits under §"What this guide does
not cover" as an open product question. (This paragraph once asserted that
richer design as shipped fact. It was a design brief, written in the TODO
voice in the historical migration record
(`docs/virgil-design-system/06-panels-and-headers.md`), that turned
declarative when it was condensed into this guide — which is why the
contract above is now testable rather than merely written down. Task 184.)

**Every card list is arrow-navigable, through the shell.** `CardListPanel`
makes its list body focusable and owns ArrowDown/ArrowUp (step the selection
through the RENDERED, archive-filtered set, wrapping) and Enter on the list
itself (re-activate the selected card); the stepped-to card scrolls into view.
Arrows inside a card's own field edit text. A panel supplies only what a
keyboard activation does beyond selecting — `onActivateItem`, usually the jump
to the card's anchor through its own Jump gate (`dockedJumpDoors(…).keyboard`,
minted together with the card's Jump button, `.button(card)` — task 1343; no
docked panel spells `.withJump(` itself). No panel
wires `useCycle`/`useListNavKeys` itself; the five that never copied those
lines had no keyboard nav at all. Task 964, pinned by
`panels/_shared/__tests__/card-list-keyboard-nav.test.tsx`.

**Arrowing quiets hover as PAINT, never by disabling input.** The mouse usually
rests over some card while the user arrows, and its `:hover` would compete with
the keyboard selection. An arrow calls `markKeyboardNav(list)`, which stamps
`data-kbd-nav` until the list's next pointer move or press; a card hover cue
written `pointer-hover:` (the globals.css variant: `hover:` minus that list)
goes quiet meanwhile. Never `pointer-events:none` the list for this: a
still-mouse click or wheel would then go through it (task 1618, pinned by
`components/__tests__/keyboard-nav-hover.test.tsx`).

The panel strip (`IconStrip` in `EditorPane.tsx`; vertical column of
toggles) has a **stated** width, `--icon-strip-w` (46px, globals.css) — not a
content-sized one: zen derives normal view's page width from it
(`normal-view-rails.ts`, task 1178), so never let strip contents size the
strip. Top→bottom it holds the view-controls pod (a bordered
`bg-surface/70` chip around the collapse/expand toggle), one `StripButton`
per panel placed on that side, then the omni filter menu, which sits in the
flow under the last button (the strip is sticky and content-sized; nothing
pins it to the bottom). Every toggle — strip buttons and the collapse
toggle alike — is `iconbtn-md iconbtn-toggle` (24×24) with `aria-pressed`;
the "on" paint is the shared control-selected path
(`.iconbtn-toggle[aria-pressed="true"]` in globals.css: tint + ink, no drawn
box), never a hand-rolled fill. The lit strip icon is the **only**
active-panel cue. A panel looks **identical whether or not it has focus**: no
per-pod stripe, ring, border, or shadow-change on focus. Pinned by
`strip-button-a11y-name.test.tsx` (task 1226).

## Resize gutters

Every draggable divider in the app — every `usePaneResizeHandle` handle —
shares ONE grip chrome: `.drag-gap.drag-gap-{h,v}.band-grip`. This section
names the RULE, not the population: the live set of handles has one owner,
`pane-drag-guardrail.test.ts`'s per-handle chrome census (a hand list here
went stale the day the tool gutter's split divider arrived — task 1583), and
the sole unchromed exception is stated below. The strip is **invisible at rest** (only the resize cursor
shows) and reveals a single centered **grip pill** on hover AND drag. The
pill's rest background is `--edge-hover`, but it rests at `opacity: 0`, so
the color a user ever *sees* is `--drag-highlight` on both hover and drag;
what distinguishes them is SIZE, growing along the pill's long axis
(28→40→44px). It's orientation-agnostic from one rule set in `globals.css`:
a horizontal gutter gets a wide-short pill, a vertical gutter a tall-thin
one, both on `::after`.
Don't hand-roll a resizer's look — put `band-grip` on a `.drag-gap-{h,v}`
element and spread the `usePaneResizeHandle` props on it (the pane-resize
engine at `src/lib/pane-resize/` owns every divider gesture in both silos
and toggles `.dragging` on the handle itself).
The pill is centred along its gutter through a seam, `--band-grip-center`
(default `50%`; `top` for vertical, `left` for horizontal). A gutter that
hosts its own control at the midpoint sets it to clear that control rather
than letting the shared pill hide underneath — today only the code splitter,
which places the grip just below its sync-arrows pill (task 813). Engine
gutters in the editor render at `--pod-gap` — except `BottomEdgeHandle` (the
seam under the last docked band), which renders at `--pod-seam` because it IS
that seam (see "One question per token" above; `pod-seam-contract.test.ts`
pins its consumers) — and except the tool gutter's top/bottom split divider,
which renders at `--gutter-split-gap` (12px) because it answers a different
question: not the gap between two pods but the seam between two lozenges
inside ONE gutter (chosen live in the gutter rounds, task 1440; named in task
1583). A new gutter paints at one of these tokens, never a pixel literal —
`gutter-grab-census.test.ts` fails a literal on a gutter's own class rule.
The code splitter's drag math
needs the width as a number, so `GAP_WIDTH_PX` is pinned to the token by
`split-with-code-gutter.test.ts`.
**The grab is the gutter's, not the site's (task 1241).** A gutter PAINTS at
its token but GRABS at no less than **`--gutter-grab`** (18px — what every
editor gutter already offered, so none shrank; the Library's resizers rose to
it from 6). One rule set owns it — `.drag-gap-{h,v}.band-grip::before`, an
invisible box centred on the gutter whose percent insets read the token, so it
fits any painted thickness. Where one neighbour's edge is not free to take, the
SAME token is carried entirely past the other edge with a bias modifier,
`drag-gap-grab-end` (toward right/bottom) or `drag-gap-grab-start` — the
bottom seam (the pod above eats any upward reach), the panel↔editor gutter
(reaches into the editor, not back over the panel), and the code splitter and
Library column gutters (the pane to their left keeps its scrollbar at that
edge). Never a React hit-target child, never a pixel literal at the site:
`gutter-grab-census.test.ts` fails both.
The stacked-panel bands additionally carry `.band-grip-occlude` for an
opaque `--background` backing (they occlude omni cards showing through);
**no other gutter opts in** — every other resizer stays transparent at rest.

**The engine returns no chrome, so CI checks the other half.** Every
`usePaneResizeHandle` handle must render `band-grip` **on its own element**,
or sit on `PERMITTED_UNCHROMED_RESIZERS` (`pane-drag-guardrail.test.ts`,
keyed per handle rather than per file) with a stated reason — and an
exception buys a different *shape*, never a different palette or a different
state→color mapping: it rests transparent, paints `--drag-highlight` on
hover, and ESCALATES on drag under the engine's `.dragging` class. Today
there is exactly one: the Library list's **column boundary**
(`.list-col-resizer`, `library.css`), which lives in a content-height header
row where the 28→44px pill would overflow and clip; having no size axis of
its own to grow along, it escalates with `--drag-glow-line` instead of a
width change. Adopting the pill there needs the shared grip to become
**length-aware** first (clamp the pill's long axis to its strip's extent) — a
change to chrome shared by every other engine gutter (the live count is
`pane-drag-guardrail.test.ts`'s handle census, not a numeral here), and its own task. Before task
189 that one resizer painted `--accent` from React
`onMouseEnter`/`onMouseLeave`, which also left `.dragging` unused, so hover
and active drag looked identical.

This governs **engine-driven dividers**. A gesture the engine's shape doesn't
fit may stay bespoke (docs/agents/laws/pane-drag-stability.md "Pane-drag stability" names them), and its
chrome is its own affair — the Outline focus-band edge handles paint
`--accent` legitimately, and are not a violation of the sentence above.

### Accessibility posture (recorded, not deferred by accident)

**Virgil does not yet commit to keyboard or screen-reader operation of its
layout chrome.** That is a posture, like the absence of dark mode — write new
UI against it rather than re-litigating it per component, and don't
half-implement it: **a control that announces itself and then cannot be
operated is worse than one that stays quiet.**

For resizers that means: the engine emits `aria-hidden` on every handle, and
no divider carries `role="separator"` / `aria-orientation` / `aria-label`.
Until task 189 four of the then-ten engine handles did — a *named, valueless,
non-operable* splitter ("Resize My Papers pod") — while the other six said
nothing. **Nothing in the app that resizes anything is focusable or
arrow-operable**: not any engine handle (counted by
`pane-drag-guardrail.test.ts`, the number's one owner), not `FloatingPanel`'s 5 edges,
not `EditorPane`'s 4 margin guides, not the Outline focus band's 2. (Those
are source sites, not painted counts — the Library list renders its column
boundary once per boundary.) The bespoke families had the same defect one
step further gone: `aria-label` on a bare `<div>`, whose implicit role is
`generic` — which ARIA forbids naming, so the labels were inert, announcing
nothing while reading to every developer as a contract. All CI-pinned
(`pane-drag-guardrail.test.ts`, empty allowlist).

What it would take to change the posture, whenever it is worth doing: make
handles focusable, add arrow-key resize through the same `clamp`/`commit`
spec, and wire `aria-valuenow/min/max` from each consumer's clamp — then the
`separator` role becomes true. That is a real design cost (10+ new tab stops
in a dense writing UI), which is why it is a decision and not a bug.

Don't hand-roll the *gesture* either: the engine's spec is per-frame
imperative CSS-var `apply()` (RAF-coalesced, equality-bailed) + `commit()`
exactly once on release — never per-frame React state, store notifies, or
localStorage. The ONE sanctioned exception: when a render-derived layout
decision needs the live value (sole case today: `SplitWithCode`'s
`liveRatio`, driving the compressed-gutter flip + clip fade), LOCAL state
set from the engine's `apply()` (≤1 per frame) is permitted — children must
bail on element identity and persistence stays commit-once. Heavyweight pane
content (iframes, full editors) wraps in `PaneFreeze`; gesture-time observers
park via `parkDuringLayoutGesture`, and text-anchored overlays suppress via
`useLayoutGestureActive` (all keyed on the edge-only `LayoutGestureBus`,
which carries the OS window resize AND a content drag as well as pane drags —
a follower wired once covers all three). A bespoke window-listener divider
fails CI — the guardrail keys on the resize cursor chrome AND the shared
`.drag-gap`/`.band-grip` classes above (`pane-drag-guardrail.test.ts`), and a
new `resize` **or `scroll`** listener that neither parks nor suppresses fails
the census in `window-resize-guardrail.test.ts` /
`scroll-listener-guardrail.test.ts` (the scroll half because a CONTENT drag
auto-scrolls the document, so its followers are the scroll listeners — a user
scroll is not a gesture and is unaffected); doctrine in docs/agents/laws/pane-drag-stability.md "Pane-drag
stability" + "Layout-gesture stability".

## Code view

The CodeMirror LaTeX-source pane (right of the `SplitWithCode` divider)
is a focused, two-pane mode — treat it as a clean document column, not a
crowded workspace. The compiled-PDF pane shares the SAME right-hand slot
and inherits every rule below (task 1320): code and PDF are alternatives
in one slot, never a three-column layout; the sync-position pill is
code-only.

- **No L/R panel strips.** Both `PaneRail`s are hidden while the code
  pane is open (`useCodePaneSplit().active`); panels are unavailable in
  code view by design. Errors get their own slim sidebar inside the code
  pane.
- **Comfortable gutter, never a squeeze.** When the splitter narrows the
  editor below its natural width, gutters cap at `CODE_VIEW_GUTTER_PX`
  (48px) — a healthy left/right margin, not prose jammed to the edge.
  `EDITOR_PANE_COMPRESSED_MIN_PX` in `split-with-code.tsx` is DERIVED
  from it (300px prose + gutter×2 + 2px border), so the two cannot drift.
- **Panes do NOT auto-align cursors.** Moving the cursor in one pane does
  not scroll the other. The TipTap cursor drives a passive light-red
  **band** (`.cm-virgil-band`, `rgba(220,38,38,0.09)`) over the matching
  source lines — highlight only, no scroll. Explicit alignment is a pair
  of **sync arrows** on the divider (◄ aligns text to the code cursor, ►
  aligns code to the text cursor).
- **Errors stay in their pane.** Clicking an error in the code-view
  sidebar scrolls CodeMirror and stays in code view; clicking one in the
  visual editor scrolls + highlights the prose. One owner, one jump.

## Buttons

Five variants × three sizes via `<Button variant size>`:

- **primary** — `bg-btn-primary` (the taupe `--control-selected`, not the `--accent` brown) text white. At most one per surface.
- **secondary** — `bg-surface border-edge-hover`. The default.
- **warm** — `bg-accent-light text-accent`. The "Apply / Yes" affordance
  in suggestion flows.
- **danger** — `bg-danger-soft text-danger`.
- **ghost** — transparent. Cancel, skip, de-emphasized.

Sizes: `sm` 24px / 12px font, `md` 32px / 13px (default), `lg` 40px /
13px. All share `rounded-md` (8px).

Modal footers (`<SystemDialogFooter>`, task 1258 — this describes every
shipped footer, and `dialog-footer-order-census.test.ts` holds it):

- **Cancel is `secondary`** (the default — omit `variant`). Not `ghost`: an
  unbordered word reads as a label. The footer's variants are the `Button` vocabulary itself (`primary | secondary | danger`);
  there is no alias spelling.
- **The affirmative/cued answer is rightmost** (`primary`).
- **A two-button danger confirm** (`Cancel | Delete`) puts the destructive
  answer rightmost, and does NOT cue it — Cancel holds `autoFocus` (task 386,
  `confirm-cue-policy.ts`).
- **A footer with BOTH a primary and a destructive alternative** seats the
  destructive one FAR LEFT with `className="mr-auto"`
  (`Hard update · ⟶ · Cancel | AI-managed update`). A `danger` button is never
  adjacent to a `primary` one: one Tab or one mis-aimed click away from the
  default must never be "delete".

**Don't hand-roll a button** — don't mix Tailwind utilities to imitate a
variant. Reach for `<Button variant size>`; if you need a new look, extend the
primitive (that is how `warm` replaced the scattered `bg-blue-100` /
`bg-emerald-600` patterns). Omitting `variant` is fine: it means `secondary`.
Same rule for icon buttons — put `.iconbtn-{xs,sm,md,lg}` on the `<button>`
rather than authoring padding, hover and active classes by hand.

**Guarded (task 827).** A raw `<button>` that shows a word and paints a PILL
(a fill or a full border, plus rounding and horizontal padding — in its
className or its inline style; since task 962 a fill painted only on HOVER —
`hover-on-light`, `hover-on-dark`, `hover:bg-…` — counts too, because that is
the `ghost` variant spelled by hand) fails `icon-button-a11y-guardrail.test.ts`
("a text-labelled action button renders through <Button>") unless it states
`data-button-exempt="<reason>"` at the site. No allowlist. There is ONE
primary fill: the Library's gates used to paint `--accent` brown inline and
BibCard's Submit borrowed a toggle's pressed fill — three "primaries" for one
role. `<Button>` lives in its own leaf module, `@/components/Button` (it
imports only React + the focus-indicator door, so rendering a button never
drags the storage layer into a test); `panel-primitives` re-exports it.
An exempted pill gives up the variant's `.focus-ring` along with it, so it
must spell the ring itself (task 1237). The guards read each tag RESOLVED
through the file's same-file string consts (`_source-scan`'s
`resolveConsts`), so `` className={`ml-auto ${GHOST_BTN}`} `` is the pill its
const paints, not an opaque name. Likewise every raw `<button aria-expanded>`
is a disclosure: `<PodDisclosure>`, or named in `pod-disclosure-census.test.ts`
with a reason, ringed, and drawing `<Chevron>` (the leaf
`@/components/Chevron`, `size` for a sub-14px row) — or the shared
`FoldChevronGlyph` / `MenuCaret` where that is its glyph — never a "▾/▸" text
glyph and never an inline `<svg>` (the census checks both). And the converse: a
`<button>` that draws a state-turned chevron (`rotate-90`/`rotate-180`,
`<Chevron`, `<FoldChevronGlyph`) DECLARES its state — a disclosure that
declares nothing is the shape the census exists to see (task 1305).
`PodDisclosure` is a leaf too (`@/components/PodDisclosure`), so a surface
outside the card vocabulary — Preferences' group headers — takes it as is.

**A disclosure's name is its SUBJECT, never its state** (task 1610, the
WAI-ARIA disclosure pattern). `aria-expanded` is the state channel; a name
that ALSO flips ("Collapse card") is announced as "Collapse card, expanded" —
the state twice — and, as an `aria-label`, replaces whatever the control
visibly says. So the name names what opens: the card header is "<Kind> card",
the fold chevrons "Section" / the pod's kind (`foldChevronAttrs`), the outline
twisty "Section: <heading>", the picker caret "Details". The SIGHTED hover hint
may keep its action wording, because a tooltip reads as what a click will do:
`iconHint({ label: "Details", hint: expanded ? "Hide details" : "Show details" })`.
`pod-disclosure-census.test.ts`'s fourth needle fails any element declaring
`aria-expanded` whose name is a two-string ternary — in `aria-label={…}`, an
`"aria-label":` key, or `iconHint`'s `label`. `PodDisclosure` was already
right: its name is its fixed `children`.

**A disabled `<Button>` keeps its hint.** It keeps pointer events (hover
and the press nudge are gated on `enabled:`), so the `title` / `data-hint`
that says WHY it is disabled — "Coming soon", "Library must contain at least
one style" — still shows. Put the reason on the Button; don't wrap it.

**Out of scope for the five variants:** toggle buttons with stateful
active styling (sidebar strips, top-bar mode toggles). They don't fit
`<Button>` and stay hand-rolled — a future `toggle` variant could
subsume them, but until one exists this is not drift. A toggle announces
`aria-pressed` (that is also how the census above tells it from an action
button — the Outline's Edit/Focus and the citation card's Bib toggle gained
it in task 827).

**The SHAPE may be hand-rolled; the "on" PALETTE never is.** Every toggle
"on" state in the app reads the `--control-selected*` family, on one of two
paths: **solid** (`--control-selected` fill + white label: Outline Edit/Focus)
or **tint**
(`--control-selected-tint` background + `--control-selected-ink` text/icon,
AA-verified at 5.6:1 — what `.topbarbtn[aria-pressed="true"]` and
`.iconbtn-toggle[aria-pressed="true"]` paint, and what an outlined mini-chip
like the Search panel's `Aa`/`W` mode toggles takes). A segmented choice is its
own primitive, below. A toggle never wears
`--accent`: that token is the user-overridable link / selection / mark / CTA
accent, so a retint would move the toggles that borrowed it and no others —
its own declaration says the toggle aesthetic is decoupled from it on
purpose. Where the class utilities fit, take them and drive the state from
`aria-pressed`; where you must hand-roll, still announce `aria-pressed` and
spell the treatment ONCE per control family, not once per button (task 309:
the two Search toggles were spelled twice, had drifted together onto raw
Tailwind amber + `--accent`, and were pinned by a directory census —
`src/panels/Search/__tests__/search-token-convergence.test.ts`).

**A number in a list is a label.** Footnote and example markers, section numbers
and word counts read `--gutter-number`, set back from the text they label, and
the text beside them stays strong ink. It sits at 3.5:1 on the sand on purpose:
under the 4.5:1 text floor, since the number is never the only way to read the
row.

**A segmented choice is the primitive: `<SegmentedToggle>`**
([components/SegmentedToggle.tsx](components/SegmentedToggle.tsx), task 950).
"Pick exactly one of N" — a search scope, a preview direction, a font size, a
view switch — is a named `role="group"` of `aria-pressed` segments painted on
a recessed `--segment-track`, the selected segment a white tile on it,
`rounded-md` on the track and `rounded-sm` on a segment, so a choice stays
quieter than any filled action near it. A
`.focus-ring` per segment (lifted above its neighbours; no `overflow-hidden`
clipping it), and a disabled segment whose hint says WHY (`disabledHint`, also
its `aria-description`). Four sites had hand-rolled it and drifted four ways
(grey "on", `--accent` "on", no state, no ring, an unreachable reason).
Censused by `components/__tests__/segmented-toggle-census.test.ts`: a
hand-rolled pressed group, or sibling buttons painted by one state compared to
several literals, fails CI. Independent on/off toggles (Search's `Aa`/`W`,
Outline Edit/Focus) are not a choice and stay as above.

## Inputs

`bg-surface border-edge-subtle rounded-md` (8px). Focus thickens the
border to `edge-strong`; no ring on inputs. Placeholder is
`text-ink-muted`.

**Use the primitive: `<Input>` / `<Select>` / `<Textarea>`
([src/components/field-primitives.tsx](components/field-primitives.tsx)).**
Don't mix Tailwind utilities to imitate one — the same rule `<Button>`
carries, for the same reason. This spec was prose-only until task 190, and
roughly half of ~50 field sites had drifted off it: ten spelled
`focus:border-[var(--accent)]` (the saturated, user-overridable brown — a
field that focuses to it re-colors itself with the user's card palette),
three added a spec-forbidden `focus:ring-1`, and the 4px `rounded` was
near-universal. The primitive is a leaf module (React and nothing else), so
dialogs and preference rows can take it without pulling the card stack in
behind a text box.

**The primitive owns the CHROME; the call site owns the BOX.** Background,
border, radius, focus, placeholder, disabled — those are the axes that
drifted, and they come from `fieldChrome()`. Width, padding and font-size
stay in `className`: a modal field and a citation-row micro-field
legitimately differ there and never drifted. Two axes are declared rather
than appended, because a caller's utility and a baked one that set the same
property are resolved by *stylesheet* order, not class order:

| Prop | Values | When |
|---|---|---|
| `tone` | `surface` (default) · `muted` · `transparent` | The field's background. |
| `density` | `control` (default, `rounded-md` 8px) · `dense` (`rounded-sm` 4px) | Which rung of the radius scale — see "Radius scale": a primary control is 8px, a "form input inside a popover" (card micro-field, popover, inline card row) is 4px. |
| `invalid` | boolean | Conflict state: border + text flip to `--danger`. Never hand-spell a red. |

**The `library/` silo takes the primitive too, box inline** (task 1012).
Its fields used to paint their chrome in `style={{…}}` with
`outline: "none"` and no focus state at all. Now: `<Input density="dense"
style={{ width, padding, fontSize }}>` — the box may stay inline, the
chrome may NOT (an inline `border`/`background`/`outline` beats the
primitive's classes, focus-visible thicken included). Both "search the
library" boxes are one control, `LibrarySearchInput`. The field-chrome
census reads `style={…}` (named style consts included) in both silos.

**Field labels: use `<Field>`, never a sibling `<label>`** (task 869). A
label written beside its control with no `htmlFor` labels nothing — clicking
it focuses nothing and a screen reader announces an unlabeled box — and five
dialogs had done exactly that, in four class strings. `<Field label="Name">
{({ id }) => <Input id={id} … />}</Field>` owns both the association (a
`useId` handed to the control) and the label's typography:

| Prop | Values | When |
|---|---|---|
| `register` | `section` (default: 11px medium, `text-ink-subtle`) · `row` (11px sentence-case `text-ink-subtle`) | `section` for a dialog field label; `row` for a label LEFT of its control in a dense form. |
| `layout` | `stack` (default for `section`) · `inline` (default for `row`) | Label above vs. beside the control. |
| `control` | `native` (default) · `group` | `group` when the control is not a labelable element (CodeMirror, `FontPicker`, `SizeStepper`): the label renders as text and the widget names itself with `aria-labelledby={labelId}`. |

A **group of checkboxes or radios** (the Print dialog's element and panel
sets) is named by a `<legend>`, not a `<label>`: use `<Fieldset legend="…">`
from the same file. It renders `<fieldset>` + `<legend>` in the same
`register` map (default `section`), so a group's caption cannot drift off the
field-label register — `section-caption-census` fails any other `<legend>` in
`src/` (task 1498).

A **dropdown is `Select`**, a real `<select>` whose list is drawn as a Virgil
menu (`.field-select`, `appearance: base-select`). The browser keeps the keyboard
and focus, so while the list is open the keys belong to an `<option>` inside the
page: a door that listens for Escape or Enter leaves those alone. Nothing falls
back to the system's blue: `accent-color` is set once, on `:root`.

A **single-choice set of cards or swatches** (NewDocumentModal's document
type, the collaborator identity colours) is a radio group, not a row of
buttons: `role="radiogroup"` labelled by its `Field`, each option
`role="radio"` + `aria-checked`, one tab stop (roving `tabIndex`), arrow keys
move choice and focus together. The contract is ONE hook,
`useRadioGroup` (`src/hooks/useRadioGroup.ts`, task 1216) — spread its
`groupProps` / `radioProps(i)`; never hand-roll the key handler. Selection
must never be signalled by colour (or a border) alone: every option renders
the shared `RadioMark` (`src/components/icons/RadioMark.tsx`, task 1279) — a
ring that holds a dot for option cards, a check over the chosen colour for
swatches — and `radio-mark-census.test.ts` fails a consumer that doesn't.

**Virgil-bar tabs** follow the same rule (task 2026-12-08-1732): the active
tab carries `aria-current="page"` (role=tab/`aria-selected` is ruled out by
the role-button census), a faded close × lifts its fade on keyboard focus
(`group-focus-within` / `focus-visible`) as it does on hover, and every
pointer-only door has a key: F2 renames a tab (`tab-rename-key.ts`), and
Enter on the already-active tab does the same. A container that needs a key
beyond Enter/Space adds it through `activatableProps(…, { onOtherKey })`,
never a second `onKeyDown`.

**Intended exceptions, so the next audit doesn't re-file them.** A
*chromeless search box* — a bare field inside a container that already
paints the border (Search, Errors, the bib picker, the bib review-request
note) — is **`<Input tone="bare">`**: transparent at rest, and the
primitive's `focus-visible:border-edge-strong` draws the edge from nothing
(task 2026-12-09-1754; until then all four stripped `outline-none` with no
replacement — persistent tab stops whose only focus cue was the caret). A
`border-b` inline rename editor (tab strip, outline) and a NodeView field
styled from `globals.css` are different controls and stay hand-rolled. CI:
`field-chrome-guardrail.test.ts` → "a stripped outline is replaced" fails a
raw `<input>`/`<textarea>` whose className strips the outline with no
`focus:`/`focus-visible:` replacement, outside a reasoned allowlist. So are the non-text
natives — range sliders, color swatches, checkboxes and radios — which
`<Input>` cannot even express (`TextInputType` makes `type="color"` a
compile error). The **numeric steppers** (`SizeStepper`,
`PanelTextSizeRow`) are NOT exceptions: they are ordinary fields with
`tabular-nums`, and they dropped their rings to match this spec.

**A colour swatch is `NativeColorInput`** (`src/components/NativeColorInput.tsx`,
task 2026-12-06-1703). A native picker has two channels — live `input` while
it is open, `change` when it is dismissed — and React's `onChange` is the live
one, so a raw `<input type="color" onChange={commit}>` commits on the first
pixel the user touches. The door binds `onCommit` to `change` and an optional
`onPreview` to `input`, stays uncontrolled during a pick, and appends the focus
indicator. CI: `native-color-input-census.test.ts` (allowlist empty).

**A slider is `RangeField`** (`src/components/RangeField.tsx`, task 1653):
the range input plus its `tabular-nums` readout (muted, width derived from
the widest printable value; `after` the track, or `corner` on a stacked
field's caption line), track width from a stated set (`xs`/`sm`/`md`/`fill`).
Its fill is the root `accent-color` (`--control-selected`) — no slider or
checkbox repaints itself `--accent`. `range-field-census.test.ts` fails a raw
`type="range"` elsewhere and any `--accent` control fill.

Card title input is borderless except a 1px `var(--ink-strong)` underline
on focus — drawn as an inset `box-shadow`, so focus never shifts the card
(one rule in `globals.css`, `.card-title-input` / `.card-title-focus`, task
1611) — transparent bg, sans 0.78rem weight 500. Its width follows its text
and is re-measured on every completed font wave (`autoSizeInput` subscribes
to `onFontReady`), so a title mounted before its font loads is not clipped.
Don't reuse this style. (It is already its own primitive, `CardTitleInput`
— the pattern that made the missing ordinary one conspicuous.)

### A field whose value is owned elsewhere

**A field that edits something another thing owns holds a DRAFT, commits on
a stated EDGE with a guard, and RECONCILES from the source while it is not
dirty** — [`useFieldDraft`](components/field-draft.ts), a leaf beside the
chrome primitives. The three obligations are not stylistic: a field with no
draft is *not typeable at all* (React's controlled-input contract resets the
node after every event whose handler wrote no state, so a validating
`onChange` rejects the partials on the way to a valid value); an unguarded
commit fires the owner's setter for a bare focus+blur, and those setters
have side effects beyond the value (a title's `titleAuto` provenance, a
pristine flag, a `setNodeMarkup` transaction — an undo step and an autosave
arm for an edit that did not happen); and an unreconciled field shows a
value the store no longer has and writes it back over what landed.

The COMMIT EDGE is **blur + Enter**, not per keystroke, wherever the commit
writes a store: a per-character commit on a colour writes a preference (and
fires a cross-window sync) for every intermediate string.

**The swatch + hex pair is one control, `HexColorField`**
([src/components/HexColorField.tsx](components/HexColorField.tsx)) —
normalize (`c45a5a` → `#c45a5a`, lowercased), validate on commit, flash the
primitive's `invalid` for 800 ms and revert. Preference rows own their label
and their reset link around it; they do not re-render the pair.

CI: [field-draft-census.test.ts](components/__tests__/field-draft-census.test.ts)
— every DOM `defaultValue` reconciles (asked per SITE against the enclosing
declaration), and no second file renders the swatch+hex pair. Both
allowlists empty.

CI: [field-chrome-guardrail.test.ts](lib/__tests__/field-chrome-guardrail.test.ts)
censuses both silos — every raw `<input>`/`<select>`/`<textarea>` painting
its own chrome must be on `PERMITTED_BESPOKE_FIELDS` (empty; a hit is
migrate-it), and the accent-focus and ring bans hold over primitive calls
too, since `className="focus:ring-1"` is the same defect one indirection in.

There is no on/off switch control. A binary setting is a checkbox (`CheckSquare`,
below); a pick-one-of-N is a `SegmentedToggle` ("Buttons" above).

### The checkbox glyph

**One component draws every checkbox: `CheckSquare`** (`CheckSquare.tsx`, a
leaf module re-exported by `panel-primitives.tsx`)
— a 14-unit rounded square (`rx=3`, 1.5 stroke) in a 16 viewBox plus the tick
`M4.5 8l2.5 2.5 4.5-5`, rendered at the variant's own size. Two variants today,
and a call site picks one; **it never passes a colour**, because a colour prop
is the door a sixth hex literal walks through:

| Variant | Size | Checked box | Tick |
|---|---|---|---|
| `done` (Todo done-toggle) | 14px | `--checkbox-fill` | `--checkbox-mark` |
| `ai-request` (the per-card AI toggle) | 12px | stays hollow | the `aiRequest` accent's ink |

The box EDGE is `--muted-light` at both variants — one read, no aliasing rung.
The two inks come from two different SSOTs on purpose: `done` is neutral chrome,
so it reads `globals.css`; the AI tick is a KIND IDENTITY, and those live on the
panel-theme registry, whose own header says the `aiRequest` / `error` system
accents were folded into `DEFAULT_PANEL_COLORS` so they derive from one source
"instead of string-literal hexes" — which `#0369a1` had been, and `aiRequest`
had no reader at all until this glyph took its ink.

This line used to read *"Checkbox: 16×16 box, off `border-edge-strong`, on
`bg-accent`"* — a spec with **no implementation anywhere in either silo**, while
the two real checkboxes were 14-unit, `--muted-light`-edged, and hand-authored
twice from five raw hex literals (task 2026-08-02-287). A spec that describes
nothing is the "stated invariant with no consumer" failure, one document over.

The exceptions are the three **native** `<input type="checkbox">` — the confirm
door's "Don't show this again" (one checkbox now, rendered by `ConfirmDialog`
for every suppressible confirm; it used to be hand-authored inside the archive
dialog's own `message`), and the Library's PDF-drop intro and "Cited only"
filter. All three are browser controls inside a dialog or a filter row,
unstyled by choice (the Library pair sets only `cursor`), and none is a glyph.
If one ever wants the app's look it takes `CheckSquare`, not its own SVG.
This list is ENFORCED, not prose: `checkbox-glyph-ssot.test.tsx`'s native-checkbox
leg pins every production `<input type="checkbox">` to exactly these three files,
so a fourth fails and names `CheckSquare` (task 2026-11-17-1667 — the tool
gutter's two to-do lists had ticked a to-do with a native box nobody listed).

**Every to-do done toggle is `TodoDoneToggle`** (`src/components/TodoDoneToggle.tsx`,
a leaf beside `CheckSquare.tsx`): the card header, its float chrome and both
tool-gutter lists render it, so a to-do looks the same wherever it is ticked. It
owns the one label pair — "Mark done" / "Mark not done", naming the action — and
the caller owns only placement (`className`). A style keyed on its state reads
`[aria-checked="true"]`: it is a button, which has no `:checked`.

**A plain labelled checkbox is `<Checkbox>`** (same leaf, task 903): glyph +
visible label + `role="checkbox"`/`aria-checked`, one control. A toggle that must
own its `<button>` (stop-propagation, hints — the Todo done-toggle, the AI-request
toggle) spreads `checkboxSemantics(checked)` beside a `<CheckSquare>`. Nothing
else spells the role, and nothing draws a box from a `<span>` filled with
`--accent` — Fonts…' pin toggle and Print's option rows did, and are retired
(`checkbox-glyph-ssot.test.tsx` census).

**An include/exclude row is a checkbox too** (task 1028): a list row that toggles
whether its item counts — the Word Count breakdown — is `<Checkbox>` with its
figures in the `trailing` slot (pinned right; the label grows), never a bare
`<button>` with a `{on ? "✓" : ""}` tick. The census flags that conditional tick
anywhere outside a declared holdout.

**A row's hover-revealed remove X is a SLOT, not a patch** (task 1280): it
takes the row's trailing cell — the cell's own content (Recents' relative time)
turns `invisible`, keeping its width, while the X shows on row hover / focus /
menu-active — and it paints NO background, so it reads on whatever tone the row
has. Never an absolute overlay with a hard-coded `bg-[var(--background)]` (a
beige square on a white menu). Inside a `<Menu>` the same verb is keyboard-
reachable: `useMenuItem({ remove })` → Delete/Backspace on the active row.

### Reset-to-default (task 903)

**One per-row reset control: `ResetButton`** (`ResetButton.tsx`, a ghost
`Button`). It is ALWAYS present and DISABLED at the default — never hidden
(hiding reflows the row and hides where reset lives), never a raw underlined
`<button>`. Its accessible name is "Reset <what>"; the visible text is "Reset".
Every resettable preference row ends in it (colour, slider, font rows; the
panel-typography grid; Fonts… categories).

A reset that replaces MANY settings at once ("Reset to defaults") is a
`variant="danger"` button in the footer's destructive slot (far left — "Modal
footers") and is UNDOABLE: it snapshots what it replaced and the footer offers
"Undo" as a live status until the next change. Undo, not a confirm: a confirm in
front of an undoable action is friction without protection. Preset delete and
save-over-an-existing-name take the same Undo. So does a card delete
whose card unmounts with it (the Bibliography's "Delete entry", task 953): the
PANEL holds a one-line status strip — "Deleted ‹key› · Undo · ×" — until the
user undoes, dismisses it, deletes again, or switches paper.

Converging the two `--checkbox-*` tokens onto the toggle family
(`--control-selected-tint` is 3/0/4 away from the fill in RGB;
`--control-selected-ink` is a visible near-black → taupe move for the mark) is
the obvious next step and a VISUAL decision — the tokens ship seeded to the
literals they replaced, so 287 moved no pixel.

## Hints, tooltips & keyboard shortcuts

Virgil has **one** hover/focus affordance, rendered app-wide by `HintLayer`
(mounted once in `src/app/page.tsx`). It is the production replacement for
native `title=""` tooltips and the engine behind Helper mode. **Don't** use
`title=""` for tooltips and **don't** hand-roll hover popovers — add hint
attributes and let the single controller do the rest (delay, positioning,
keyboard a11y, dismissal). CI-enforced over both silos by
[native-title-tooltip-census.test.ts](__tests__/native-title-tooltip-census.test.ts)
(task 1236): no `title=` on a JSX intrinsic or on a prop-spreading primitive
(`Button`, `Input`, …); the one exemption is `<iframe>`, whose `title` is its
accessible name. A DISABLED `Button` keeps pointer events, so its refusal
reason is `data-hint={reason}` too.

**Stated exception — CodeMirror's own overlays.** Inside a CodeMirror surface
(code view, source pod, style editor) the LaTeX command hover tooltip and the
autocomplete list are CodeMirror's, not hand-rolled: they are reference/menu
content anchored to a source position. They wear Virgil's MENU look through
ONE fragment, `CM_PALETTE_OVERLAYS` in `src/lib/codemirror/virgil-cm-palette.ts`
(task 1761), which every surface spreads (pinned by `color-token-consumers.test.ts`).
Enabling a new CodeMirror feature with a stock look means adding its selectors
to `CM_OVERLAY_STOCK_SELECTORS` there.

### Adding a hint

Spread `useHint(...)` onto an element, or wrap it with `<Hint>`:

```tsx
const hint = useHint({ label: "Open actions menu", keys: "Mod+/" });
<button {...hint}>Actions</button>

// …or without touching the child's props:
<Hint label="Delete" keys="Backspace"><IconButton …/></Hint>

// An ICON-ONLY control takes `iconHint` — one label, tooltip AND name:
<button {...iconHint({ label: "Close tab" })}><CloseIcon /></button>
```

Both just stamp the attribute protocol that `HintLayer` reads:

| Attribute | Meaning |
|---|---|
| `data-hint="Label"` | The tooltip text. 1–4 words. Optional — omit for a shortcut-only hint (just the keycap, e.g. the ⚡ button's "⌘/"). |
| `data-hint-keys="Mod+/"` | Optional shortcut, rendered via `<Kbd>` (plain light text inside the bubble). At least one of label / keys is required. |
| `data-hint-pos="above\|below\|left\|right"` | Optional placement nudge (flips/clamps to fit). |

The bubble appears after a ~550 ms hover (the Notion-style beat), instantly on
keyboard `:focus-visible`, and instantly for every hinted element while Helper
mode is on. It dismisses on Escape / scroll / pointer-down / pointer-leave and
positions via `useFloatingMenuPosition`.

**Accessibility:** `data-hint` is *not* an accessible name — it is a CSS
tooltip hook. An icon-only control needs both, and takes them from ONE string
through **`iconHint({ label })`** ([Hint.tsx](components/Hint.tsx)), never by
hand-pairing the two attributes. Where the element already has visible text,
that text is the name — keep `useHint`/`data-hint` alone and don't add a
redundant `aria-label` (an `aria-label` that disagrees with visible text is a
worse defect than a missing one). A tooltip that must say more than the name
passes `hint` beside the label; it is still one call, so the two can't drift.

**A hint is never a name by hand** (task 609, leg E of the guardrail below): no
element may carry `data-hint={X}` and `aria-label={X}` from one value. On an
icon that pair is `iconHint({ label })`; on anything showing text it REPLACES
the visible name with the tooltip (the print dialog's marginalia row announced
"Enable marginalia in the editor first."), so the hint goes to
`aria-description` and the text stays the name — through
**`describedHint(text)`** ([Hint.tsx](components/Hint.tsx)), `iconHint`'s twin:
one string, tooltip AND description, `null` stamps nothing (so a greyed reason
is `describedHint(disabled ? why : null)`). Hand-pairing `data-hint={X}` with
`aria-description={X}` is the same two-copies-one-string defect and fails the
same leg (task 1438; 19 sites converted). Leg E reads every opening tag
and needs no icon/text classifier — computed children (`{label}`,
`{children}`) had walked past both of the older legs. A control whose content
IS state says so: a checkbox row is `role="checkbox"` + `aria-checked`, a
segmented choice is `aria-pressed`.

That rule is CI-enforced over both silos by
[icon-button-a11y-guardrail.test.ts](components/__tests__/icon-button-a11y-guardrail.test.ts),
which reads markup and fails an icon-only `<button>` that announces nothing, or
that spells its label twice. Task 142 named the sweep and deferred it; the
guardrail exists because the half-finished state — cards migrated, panel chrome
not — is what let `StatusCluster`'s toolbar toggle announce "Expand toolbar"
while its tooltip said "Collapse toolbar". Both allowlists are EMPTY: `data-hint`
is not a name, and there is no true statement of the form "this control is
icon-only and should announce nothing."

**The TEXT-BEARING half of the rule is CI-enforced too** (task 424, leg D of the
same file): a `<button>` showing a literal word must carry no `aria-label` at
all — the allowlist is EMPTY for the same reason. The census had been scoped to
the shape of the last defect, and four sites accumulated behind it: two
disclosure toggles restating their own "Original text", and a library "Pop out"
button announcing "Open this paper in a new tab", which a voice-control user
saying "click pop out" never reaches (WCAG 2.5.3 *Label in Name*). A control that
genuinely must announce more than it shows takes `aria-labelledby` (pointing at
its own visible text plus the extra) or a visually-hidden span — both keep the
visible text IN the name. Leg D asks a LOWER-BOUND question (a literal word, with
`aria-hidden` and `<svg>` subtrees skipped and every computed expression
ignored), so it fails toward silence like its siblings; the shapes it cannot see
— a computed label, and a toggle NAMED for the mode's inverse — are pinned by
render in
[accessible-name-agrees-with-visible-control.test.tsx](components/__tests__/accessible-name-agrees-with-visible-control.test.tsx).

**Naming a toggle.** A control with `aria-pressed` announces its state through
that attribute, so its NAME is a single stable phrase for the MODE, never a
state-flipped verb — "Figure number, toggle button, pressed", not "Show figure
number, pressed", which reads as a control that is already showing (the
precedent was the omni "Blank this gutter" toggle, retired in task 807). And the name
is for what pressing it DOES, never for the surface it suppresses. The TOOLTIP
has no state channel of its own, so it *is* state-dependent — pass it through
`iconHint`'s `hint` beside the stable `label`, from the one call site.

### Keyboard shortcuts — `<Kbd>`

`<Kbd keys="Mod+Shift+N" />` renders a platform-aware keycap (`Mod` → ⌘ on Mac,
`Ctrl` elsewhere; `Enter`→⏎, `Esc`, `/`, letters…). This is the **only** way to
render a shortcut — no hardcoded `⌘…` strings. Used inside hint bubbles
(`data-hint-keys`), menus, and popover hints. `useIsMac()` / `formatShortcut()`
back it (`src/components/Kbd.tsx`). A chord an ACTION has is stated once, on
its registry row (`keybinding`, ProseMirror form `Mod-Shift-s`), and a surface
advertises it via `keysFromKeybinding(row.keybinding)` (a pure leaf,
`src/lib/keybinding.ts`, so lib code that names a chord — the empty-state
creation sentence — reads it without importing a component) — never restated; the
chord never goes into a NAME/`aria-label`. `shortcut-glyph-census.test.ts`
forbids modifier glyphs outside `Kbd.tsx`.

### Positioning

Below-center by default. Override with a zone ancestor or explicit attribute:

| Zone | Bubble position | Mechanism |
|---|---|---|
| Virgil bar / MenuBar / panel header | Below | Default |
| Left icon strip | Right of element | `[data-strip-side="left"]` ancestor |
| Right icon strip | Left of element | `[data-strip-side="right"]` ancestor |
| Card-level buttons (inside scroll) | Above | `data-hint-pos="above"` on element |

Card-level buttons (`CardTrashButton`, `CardJumpChevron`, drag handles) should use
`data-hint-pos="above"` to avoid clipping by the panel's scroll boundary.

### Helper mode

Helper mode is just the **instant, always-on** rendering of the same hints.
Toggle via the Virgil bar's ⋯ menu → "Helper mode"; `document.body`
gets `data-helper-mode="on"` and `HintLayer` drops the hover delay to 0 so every
`data-hint` is discoverable at a glance. `useHelperMode()`
(`src/hooks/useHelperMode.ts`, module-scoped `useSyncExternalStore`, persisted to
`localStorage:virgil-helper-mode`) exposes `{ on, toggle, set }`.

> Legacy `data-helper` is still read as an alias by `HintLayer`; new code uses
> `data-hint`. The old CSS `::after` callout has been removed — the bubble is JS.

## Modals

`<SystemDialog size>` — five sizes: `sm` 340, `md` 380, `lg` 520,
`xl` 720, `full` `min(96vw,1100px)`. All chrome lives in one object,
`SYSTEM_DIALOG_TOKENS` (`src/components/system-dialog.tsx`) — edit it
to re-skin every dialog at once.

Anatomy: header (title + optional subtitle) + body + footer button row, with
no hairlines or bands between them: spacing separates them. Surface is
`bg-surface`, `rounded-xl` and the detached-float shadow token `--shadow-float`
(which carries the faint edge, so there is no drawn border). Title is
`text-base font-semibold text-ink-strong`. Backdrop is `.dialog-scrim`: a light
warm `--overlay-scrim` over a 6px blur, click-to-dismiss. A dialog arrives with
one soft settle (`.dialog-frame`), and only when motion is allowed.

**A dialog with several pages uses `<SystemDialogSidebarLayout>`** (Preferences,
the AI window): a tinted sidebar holding the title and the sections, the active
page beside it, and the page's controls at its top right. A window of that kind
has one shape, and it does not scroll one long list.

**Red appears at the moment of acting.** A destructive action in a list or a
window lives in a `⋯` menu (`ItemMenu`, a `tone="danger"` row), never as a red
button on every row or in a resting footer. The confirm it raises may be red.

**A menu opened inside a modal** rides `MODAL_MENU_Z`: `SystemDialog` raises
`MenuLayerContext` for everything inside it, so no call site has to know.

Buttons render through the `Button` primitive (`<SystemDialogButton>` takes
the `primary/secondary/danger` subset of its variants — `SystemDialogButtonVariant`). The affirmative
button is `variant="primary"`, filled with **`--btn-primary`** (aliases the
taupe `--control-selected`, NOT the saturated `--accent` brown) so it reads
as a darker shade of the paper. Destructive confirms use `variant="danger"`.

`<ConfirmDialog>` is a `sm` modal pre-wired for delete-with-content
and discard-unsaved.

**A danger confirm CUES its safest button, never its destructive one**
(task 386). `autoFocus` marks the CUED DEFAULT — the button that takes
initial focus and that `Enter` therefore activates — and on a `tone="danger"`
dialog that is Cancel (or the secondary answer; a single-button danger notice
cues nothing and focus lands on the dialog frame). This is a data-safety rule,
not a styling preference: these dialogs open under fingers that are already
moving. The reporting case was a card TITLE being typed when a stray
`Backspace` reached the card shell — the confirm mounted with `Delete`
focused, so the very next keystroke of ordinary typing pressed it, and from
the keyboard's point of view "Backspace, keep typing" WAS "delete the card".
The destructive action stays fully keyboard-reachable (Tab, then Enter), which
is the right cost for a deliberate destructive choice.

**One policy leaf, read by BOTH confirm doors** (`components/confirm-cue-policy.ts`,
task 528). Virgil has two imperative confirms — `useConfirmDialog()` and
`useSystemDialog()` — and the second hand-derived this rule and got it
backwards, so a red dialog answered `Enter` with the destruction (live via Tab
strip **+** → *Reset example document*). Both now read
`confirmDialogCuedDefault()`; a hand-built `SystemDialogFooter` must place
`autoFocus` accordingly, and a button whose `variant` can be `danger` may never
carry a BARE `autoFocus` (censused in `dialog-cued-default-census.test.ts`,
allowlist EMPTY).

**One queue, read by EVERY imperative ask door** (`hooks/useAskQueue.ts`,
task 1447). An ask asked while another is open WAITS behind it — it never
replaces it. Every door that hands its caller a Promise (`useSystemDialog`,
`useConfirmDialog`, `useDocumentClassMismatchDialog`, `useCollaboratorIdentity`)
queues FIFO, renders the head with `key={head.id}` so each question mounts its
own dialog (fresh focus, fresh cued default), and resolves every outstanding
ask as its CANCEL when the door unmounts. A new imperative dialog hook uses the
same primitive; parking `resolve` in a `setPending` slot is censused in
`use-confirm-dialog-queue.test.tsx`.

**`tone` describes the MESSAGE; a button's paint describes what pressing it
DOES.** The same leaf owns `confirmActionVariant(tone)` — the tone→variant map
both doors used to spell by hand, four attributes from the cue they also spelled
by hand. The corollary is the half that was wrong on its own: **a button that
COMMITS NOTHING is never painted destructive, whatever the message's tone.** An
alert's sole dismiss button spells `variant="primary"` outright and does not ask,
and a `danger` alert (a compile failure, a handoff that timed out) carries its
tone on the MESSAGE ink instead. Red on a button that only dismisses says
*pressing this destroys content without a net*, which is untrue — the same
"a claim about the AFFORDANCE rather than about severity" reading the
external-change badge earned.

**A confirm may be SUPPRESSIBLE — and which ones may be is a rule, not a
per-caller choice** (task 492). A confirm that guards a *deliberate* and
*reversible* gesture is pure friction once read: the "archiving removes this
footnote's marker" notice. (The first such prompt — "Re-anchor this note?" at
the end of a margin-card drag — was DELETED rather than suppressed, task 1423:
a reversible DROP asks nothing at all, and a drop may confirm only a
`tone: "danger"` outcome, which is never suppressible. Before reaching for
`suppressId`, ask whether the confirm should exist.) Those declare `suppressId` on the IMPERATIVE door
(`useConfirmDialog().confirm({ … , suppressId })`), which renders one shared
"Don't show this again" checkbox, persists the answer in
`components/confirm-suppression.ts`, and — the half only the door can do —
resolves a suppressed confirm `true` with **no dialog mounted at all**. Three
consequences. A **`tone="danger"` confirm may never be suppressible**: RED means
the action destroys content without a net, and a remembered "yes" to a
destruction is the armed-default trap task 386 took off the keyboard, arriving
through persistence instead — the door refuses it, renders no checkbox, and
`console.error`s in dev. A suppression is minted **only by the choice it
suppresses**, so ticking the box and pressing Cancel persists nothing. And it is
never a one-way door: Preferences grows a *Restore hidden confirmations (N)* row
whenever anything is suppressed, and nothing at all when it isn't. A CONTROLLED
`<ConfirmDialog>` may not carry `suppressId` — it cannot short-circuit, so the
checkbox would be a control that appears to work and doesn't. One accepted
consequence: while the checkbox itself holds focus `Enter` does nothing (the
row below — a focused checkbox answers to SPACE), so the flow is Space, then
Tab to the answer; Enter from anywhere else in the dialog still presses the
cue, which is the ordinary case because nothing focuses the box.

**Enter presses the cued default; Escape closes. Neither depends on where focus
sits** (task 389). The cue is a VISIBLE promise — the button renders as the
accented default whether or not the shell's one-shot focus frame landed on it —
so the key must keep that promise unconditionally. Pre-389 `Enter` was gated on
`document.activeElement === theCuedButton`, which made Return silently inert in
every dialog opened from a POINTER gesture (the reported "Re-anchor this
snippet?" at the end of a drag). One rule now, in
`components/dialog-enter-policy.ts`:

| where the key lands | Enter | Escape |
| --- | --- | --- |
| the cued default button | presses it (once) | closes |
| another button inside the dialog | presses THAT button | closes |
| a textarea / contenteditable / select / link inside the dialog | the control keeps it | closes |
| a focused radio or checkbox inside the dialog | nothing — those answer to SPACE | closes |
| a plain single-line `<input>` inside the dialog | presses the cued default… | closes |
| …unless that input called `preventDefault()` | the control keeps it | closes |
| anywhere OUTSIDE a `modal` dialog | presses the cued default, stopped at document CAPTURE so the document behind never sees it | closes |
| anywhere outside a `draggable` window | nothing — it is not modal | closes |

Shift+Enter and a HELD (auto-repeating) Enter are never a dialog's key: the cue
promises what a plain Return does, and a held Return must not repeat-fire a
confirm.

Three consequences worth stating. **`preventDefault()` is how an in-dialog
control says "this Enter is mine"** — a field that consumes the key and omits it
will also fire the cued default. **One dialog answers a key**
(`components/dialog-stack.ts`), and which one is not simply "the last opened":
the topmost MODAL wins outright, because modality *is* the claim to the keyboard;
between two scrimless windows — `PreferencesModal` and `BugReportWindow` are both
`variant="draggable"` and both can be open at once — the owner is the one whose
frame contains focus; mount order is the last resort. And before any of this a
single Escape closed *every* open dialog.

**A dialog whose BODY should take initial focus says so with `initialFocus`**, a
callback the shell runs once the portal exists. Do NOT hand-roll it as a
`useEffect(…, [])` in the dialog component: the shell renders `null` until it has
mounted, so a caller's mount effect fires in a commit where the body is not in the
DOM, its ref is `null`, and (deps `[]`) it never runs again. Three shipped dialogs
had exactly that shape and their fields were never focused — `TexFilePickerModal`
ended up with no focused row *and* no cued default, i.e. a `Return` that did
nothing at all.

**Every footered dialog DECLARES its cued default.** Either an `autoFocus`
`SystemDialogButton`, or `noCuedDefault` on the `SystemDialog` for the two shapes
that deliberately cue nothing — a single-button danger notice (above) and a
picker whose real answers are body rows (`TexFilePickerModal`, where cueing
"Cancel" would make Return dismiss the picker). Pinned by
`dialog-cued-default-census.test.ts`, so "no cue" can never be read as "someone
forgot one". `autoFocus` is the CUE first and the initial-focus target second:
the shell stands down when the dialog's own body has already claimed focus (a
prompt input, a file list), so a dialog can name its Enter default without
stealing the caret from its own field.

**Focus goes back where it came from.** The shell captures whatever held DOM
focus on the open edge and returns it on EVERY close path — the cued default,
another footer button, Escape, the backdrop, an outside mousedown, a
programmatic close. It **fails safe** (a target that has since unmounted — the
trash button of the card the confirm just deleted — restores nothing, rather
than guessing a substitute) and it **stands down** (anything else already
holding focus keeps it, so an outside click that landed on a real control is not
undone). It uses `preventScroll`: a restore is a focus, not a navigation.

The shell owns this because the shell is what took the focus. Before task 531 it
took focus and returned none, so after any confirm the next keystrokes went
nowhere and `Cmd-Z` did nothing until the user clicked back into the document —
patched at exactly one call site, with the reason written down and unread. The
corollary is that **a dialog body claims initial focus with `initialFocus` and
never a raw DOM `autoFocus`**: `autoFocus` fires in React's layout pass, which
runs before every effect the shell can schedule, so it can outrun the capture
and cost that dialog its restore. Censused in `dialog-focus-restore.test.tsx`.

**Accessibility posture, otherwise unchanged.** `aria-modal` is set on the
scrimmed variant; there is still no focus TRAP, so Tab can leave a modal. A trap
and a restore are different obligations — one CONTAINS keyboard movement, the
other declines to STRAND a caret — and only the second is taken here. Same
recorded posture as the resize gutters otherwise: Virgil does not yet commit to
full keyboard/screen-reader operation of its chrome, and a half-built trap is
worse than none.

**Placement follows the SCOPE of what the dialog acts on, not the component.**
A confirm whose consequence is app- or document-wide centers and takes the
scrim; a confirm acting on ONE object the user can see — a card, a block, a
request row — passes `anchorRef` so it opens against the thing it is about to
change. Centering a surgical confirm asks the user to approve a destruction
with nothing on screen binding the question to its target. `anchorRef` keeps
`variant="modal"` (scrim stays; `system-dialog.tsx` places it on the anchor
and clamps to the viewport) — a placement of the modal variant, not a variant of
its own. The imperative `useConfirmDialog().confirm()` centers by default (it
has no source element) but takes the same `anchorRef` when the caller has one.
The whole card-delete family anchors through ONE door, `usePanelCardTryDelete`,
which REQUIRES the card's `anchorRef` (task 976) — so every kind's "This item
has text" opens beside its card; the shell (`PanelCard`) also arms the
Delete/Backspace key from the same trash thunk, so a card cannot offer one
without the other. The source-block delete (`SourcePodNodeView`, serving
`texBlock` and `forestBlock`) anchors to its pod and the AI-request row's
discard (`AIWindow`) to its row (task 1609). Still centered: the `EditorPane`
atom-archive confirm (`archiveCard(kind, id)` is reached by id from panel
callbacks and holds no element) — due `anchorRef` when its callers grow one.

**Every confirm is NAMED and DESCRIBED by the shell.** `title` is REQUIRED on
every confirm/alert door (`ConfirmDialog`, `useConfirmDialog().confirm()`,
`useSystemDialog().confirm()/alert()`, and the structural option types the
lifecycle, drop and drag-handle paths pass through) — it is the dialog's
accessible name, and a sighted reader scans it first; keep it short and a
question where the dialog asks one ("Delete item?"). The message renders in
`SystemDialogMessage`, which registers its id so the frame's
`aria-describedby` points at it — no caller wires either name (task 1609).
`system-dialog-accessible-name.test.tsx` renders every door and asserts both at
runtime.

**Two answers plus a way out.** `ConfirmDialog` takes an optional
`secondaryLabel`/`onSecondary` pair rendering a third button between Cancel and
the primary action, and `useConfirmDialog()` exposes `choose()` alongside
`confirm()` — same pending slot, same mounted dialog, resolving
`"confirm" | "secondary" | "cancel"` instead of a boolean. Reach for it when the
question has **two real answers** and the alternative would be picking one on the
user's behalf ("this applied change is still live in your document: keep it,
revert it, or cancel" — task 238). Do NOT use it to stack unrelated actions: the
two answers must be the two ways of resolving the SAME question, and Cancel must
stay the safe outcome, since Esc and the backdrop both resolve to it.

**Three answers** (task 1558): `choose()` also takes an optional `tertiaryLabel`
(resolving `"tertiary"`), drawn in the default tone so the cued default stays the
primary. Same rule, one notch wider — the card-fate dialog ("these cards hang on
the text you're deleting": Attach to previous paragraph / Keep unanchored /
Delete cards) is the case: three resolutions of ONE question, Cancel aborting
the delete.

### Positioning variants — one shell, principled variety

`SystemDialog` has a `variant` axis so surfaces that predate it fold onto the
one SSOT instead of hand-rolling `fixed z-[9999] bg-surface rounded-lg shadow-xl`.
Every variant shares the portal, the `SYSTEM_DIALOG_TOKENS` chrome, Esc/focus/
`role="dialog"` wiring, and outside-click-to-close; they differ only in scrim,
placement, and z-tier. This is the positioning taxonomy — reach for the variant
that matches the surface, don't reinvent the shell:

**The outside press has ONE door** (task 1705): any floating surface that
dismisses or commits on "the user pressed somewhere else" reads it through
`subscribeOutsidePress` (`src/lib/outside-press.ts`) — window-capture
`pointerdown`, compat-`mousedown` skip, deferred arm. `useMenuDismiss`,
`NodeEditPopover` and the scrimless `SystemDialog` are its consumers. Never a
hand-rolled `document.addEventListener("mousedown", …)`: it misses every pane
divider press (their pointerdown is preventDefault'ed, so no mousedown fires)
and, in bubble phase, every control that stops mousedown propagation.
`outside-press-door-census.test.ts` pins it.

| surface | `variant` | scrim | z-tier |
| --- | --- | --- | --- |
| modal / global-centered (confirm, alert, standalone modal) | `"modal"` (default) | yes | `MODAL_SCRIM_Z` |
| draggable tool window (Preferences) | `"draggable"` | no | `DRAGGABLE_DIALOG_Z` |
| context menu / anchored dropdown (`ItemMenu`, the bar's ⋯ menu) | *use `<Menu>`* | no | `OPEN_CHROME_MENU_Z` |
| caret / selection popup (`NodeEditPopover`, slash, citation) | *use `useFloatingMenuPosition`* | no | `OPEN_CHROME_MENU_Z` |
| resting margin trigger, in-scroll (⚡ bolt, grab handle) | — | no | `IN_SCROLL_MARGIN_TRIGGER_Z` |
| resting margin trigger, fixed (pending-change pill) | — | no | `RESTING_MARGIN_TRIGGER_Z` |

- **`variant="draggable"`** — scrimless window dragged by its header. SystemDialog
  owns the drag (one `useDragPosition`); wire a custom header strip as the grab
  handle with **`useSystemDialogDrag()`** (`{ onMouseDown, dragging }`). Pass
  `ignoreOutsideSelector` so clicking the topbar trigger doesn't close-then-reopen.
- **There was a third member, `variant="anchored"`** — a scrimless popover
  pinned at a viewport `at={{x,y}}` point, with an `outsideClickGuard` escape for
  a modifier gesture. Task 515 **DELETED** it. Its only consumer was the
  preference-mode picker, which task 495 retired as a whole dead feature; 495
  left the capability standing and SAID so, and 515 is the decision that note
  asked for. The table's own `<Menu>` and `useFloatingMenuPosition` rows already
  own the two anchored shapes it routes elsewhere (a dropdown, a caret popup),
  so the caller this variant was waiting for was not coming — and an untaken
  capability of a shared shell is a dead SSOT the next reader trusts (task 202),
  worse than none, because reaching for it you are the first caller and do not
  know it. Recoverable from git if a genuine anchored-DIALOG need ever appears;
  do not re-add it ahead of its first caller.

  **This taxonomy now has an instrument.** Every member of the union must be
  spelled by at least one production `<SystemDialog>` — the default `"modal"` by
  OMISSION, the rest literally — enforced by
  [system-dialog-variants-census.test.ts](components/__tests__/system-dialog-variants-census.test.ts),
  with the members DISCOVERED from the shell's own union and the population
  shared with the cued-default census. Allowlist EMPTY: there is no true
  statement of the form "this variant is part of the taxonomy but nothing may
  call it". So a variant and its first caller land together, or CI says so.
- `FloatingPanel`-hosted tool windows (Fonts) are a **sanctioned pod-styled fork**
  (Gabriel, 2026-07-05, task 033): they keep their resizable shell AND their pod
  chrome (`--pod-toolbar` header, `--pod-panel` body; since Sand the two default to
  one colour with no line between them, so there is no header band) — do **not** migrate them to
  `SYSTEM_DIALOG_TOKENS`. What they share with `SystemDialog` is the design TOKENS
  (no hex fallbacks on tokens `globals.css` always defines) and the dialog
  BEHAVIOUR contract, which `FloatingPanel` provides as an opt-in
  `dialog={{ labelledBy, onCancel }}` (task 1304): `role="dialog"` named by the
  title, a non-modal place on the dialog stack (`dialog-stack.ts`) so Escape
  cancels only the key-owning window, and focus restore — the same
  `dialog-contract.ts` code `SystemDialog` uses. A card float never passes it:
  a popped card is not a dialog and must not close on Escape. Close buttons on
  both kinds use the one `CloseIcon` (`components/icons/CloseIcon.tsx`).

**Imperative dialogs.** `useSystemDialog()` (from
`src/components/system-dialog-host.tsx`, provider mounted app-wide) exposes
`alert` / `confirm` — promise-returning replacements for the native
`window.alert` / `window.confirm` dialogs that render through the same `SystemDialog` chrome.
Reach for these instead of hand-rolling a one-off modal.

CI: [system-dialog-guide-census.test.ts](__tests__/system-dialog-guide-census.test.ts)
— the members named here equal `SystemDialogApi`'s, and the `<SystemDialogButton>`
variant list above equals `SystemDialogButtonVariant` (task 1613).

Don't nest modals. Use a popover for transients over a modal.

**The one sanctioned nesting is the DISCARD confirm** (task 530). A dialog that
can hold a draft declares what a dismissal costs — a `dismissGuard` the shell
asks before Escape / the backdrop / the outside-mousedown close it, or
`dismissIsFree` — and the guard that has something to lose raises a
`useSystemDialog().confirm` over its own dialog. The task-389 stack routes the
key to the top one, so the nesting costs nothing the flat case does not already
pay. Its shape is fixed: **`tone: "danger"`** (discarding destroys content with
no undo, and the tone is what cues **Cancel**, so the Enter of someone already
typing keeps their draft), **"Discard changes?"** as the title, **Discard** and
**Keep editing** as the two labels, and the FOOTER Cancel asks the same guard —
a footer button never enters the shell's door, so without that the one
deliberate dismissal would be the silent one. Never prompt on a PRISTINE close:
a prompt nobody needs becomes furniture, and people click through furniture.

### Menus

`<Menu>`/`MenuProvider` (`src/components/menu/`) is the **canonical dropdown /
context-menu primitive** — the menu-side sibling of `SystemDialog`. Reach for it
for any command menu, kebab, or anchored dropdown; don't hand-roll a portal +
`z-[9999]` + a bespoke `document.addEventListener('mousedown')` closer. One
`MenuProvider` owns, per open menu:

- **positioning** — the single `useFloatingMenuPosition` call (measured, viewport-
  clamped, `placements` tried in order, RAF-coalesced `trackAnchor` re-anchor);
- **portal** — always body-portaled (escapes the sticky-bar / stacking-context
  trap above). There is no docked/inline mode (task 751): a menu that must
  follow a toolbar trigger passes a LIVE anchor (`elementAnchor`) and lets the
  positioner flip, clamp and — with `maxHeight` — cap it; never a hand-rolled
  flip into placement classes;
- **z-tier** — `OPEN_CHROME_MENU_Z` (2000), so it composes above the float layer;
- **dismissal** — one mousedown-outside + Escape controller (`useMenuDismiss`),
  with `excludeRefs` to exempt an outside trigger and nested popovers;
- **keyboard / roving nav** — one `useMenuKeyboard` controller; items opt in via
  `useMenuItem` (or `<MenuItemsFromRegistry>`) to gain arrow-nav + the roving
  active highlight. Items never take `.focus()` (roving `aria-activedescendant`
  only) so the editor caret never moves. A menu whose keys a DIFFERENT owner
  drives (the `\` popup: its ProseMirror plugin owns the arrows) still
  announces its row through the same door — `claimActiveDescendant` on the
  editable (`caret-host.ts`) — with `role="menu"` + `menuitem` rows carrying
  stable ids (task 1702; `caret-menu-aria-census.test.ts` asks every declared
  menu this question);
- **container surface** — `.menu-surface`, stamped on the container: background,
  border, shadow and radius, each from the `--menu-*` tier in `globals.css`
  (see **Menu surface** below).

**Sub-menus** (task 1361; reference: `BarMoreMenu.tsx`'s Commands). A sub-menu is
a NESTED `MenuProvider` mounted by its row inside the parent menu, anchored to
that row and placed `right-of` → `left-of` (so it escapes sideways at a window
edge), never an `absolute left-full` child. The R6 provider stack does the rest:
only the innermost open menu owns the keyboard, Escape pops ONE level, and the
child's container joins the parent's click-outside exclusions on its own. The
row is a registered item that spreads `menuTriggerAria("menu", open)`, keeps the
parent open on activation (`keepMenuOpen`), and opens the child on hover, click,
Enter/Space and ArrowRight (the parent's `onArrowHorizontal`); the child closes
on ArrowLeft (its own `onArrowHorizontal`) and lands its cursor on the first row
when opened from the keyboard. Its activedescendant host is the parent's trigger
(`AnchoredMenu`'s render props hand it over as `triggerEl`).

**Menu surface.** The four chrome axes are the PRIMITIVE's, not the caller's
(task 295). A consumer passes `containerClassName` / `containerStyle` for
**width, padding and docked-anchor placement only**; a background, border,
shadow or radius written there fails
[menu-surface-guardrail.test.ts](components/menu/__tests__/menu-surface-guardrail.test.ts),
which censuses every `<MenuProvider>` / `<AnchoredMenu>` mount in both silos —
including a class string composed into a local `const` and passed by name, the
dialect MenuBar's two dropdowns actually shipped.

The values live on `--menu-bg` / `--menu-border` / `--menu-shadow` /
`--menu-radius`, aliased onto the pod tokens: the grab + lightning menus are the
house reference and already consumed them, and `--pod-radius` is the radius tier
every menu converged on in task 134. Aliases rather than copies, so a decision
that menus should sit deeper than the editor pod is one line in `:root` and
cannot drag cards or panels along — which is what made picking between the tight
pod halo and Tailwind's `shadow-lg` a real judgment call the first time.

Why this belongs to the primitive at all: before 295 it owned behaviour and
delegated all four axes, so ~12 containers hand-authored their own surface and
drifted into **six** vocabularies — the pod tokens inline (7 menus), an exported
`MENU_SURFACE_CLASS` on `--border` + `shadow-lg`, MenuBar's two hand-copies of
that string, and `BibEntryPickerMenu`'s third border grey + third shadow. Task
134 converged the radius axis site-by-site, which is exactly what guarantees the
next axis drifts the same way while the primitive owns no surface. Every one of
these menus floats or portals, so there was never an inline-vs-floating
distinction to justify one depth on the editor's menus and another on the
header's.

A menu whose look is its IDENTITY passes `surface="none"` and takes an allowlist
entry stating why — today only `LabelRefPopover`, whose amber edge and halo bind
it to the amber `\ref` highlight in the text it points at. "It looked like that
before" is not a reason; each of the six vocabularies could have said it.

**`ItemMenu`** (the three-dot card/panel menu in `panel-primitives.tsx`, used by
all 8 card panels + `CardViewModeMenu` + Outline's view options) is **folded onto
this primitive** — it's a
thin shell that keeps its `align` + `children` API and the auto-injected
`PanelTextSizeRow` row, but delegates portal / positioning / dismiss / z / Escape
to `MenuProvider` (retiring its old `fixed z-[9999]` portal + hand-rolled
mousedown closer). A wrapping `onClick`→close preserves the old "any click inside
dismisses" semantics + the stopPropagation fence against the card header.

**A panel-header kebab's colour row is `PanelThemeMenuRow({ keys })`** (in
`PanelThemePicker.tsx`, task 1163) — never a hand-rolled `<div>` around a
`<PanelThemePicker>`. The row owns its chrome and stacks multiple keys (Notes
passes `["note", "highlight"]`); the picker takes no `label` and names itself
from `PANEL_THEME_COPY` (`panelThemeColorLabel`, `src/lib/panel-theme.ts`), the
same table the Preferences "Panel theme" rows read, so a colour has one name
everywhere. Pinned by `panel-theme-menu-row-census.test.ts`.

**Every ROW inside a menu is REGISTERED — there is no "opaque children" tier.**
This sentence used to end *"opaque children still work without per-item
registration — wrap them in `useMenuItem` when a menu wants roving nav"*, and
that was false in the one direction that costs: an unregistered row does not
merely miss arrow-nav, it is **keyboard-DEAD**. The enclosing provider installs a
window-CAPTURE keydown while it is open and consumes Enter / Space / every arrow
whether or not the registry holds anything, so an empty registry is strictly
worse than no controller at all — the key the focused row needed is
`preventDefault()`ed on its behalf and nothing runs (task 477; it shipped that
way on every panel header ⋮ and every card ⋮ for a release cycle). Reach for
`<MenuActionRow>` (a command; `tone="danger"` for a destructive one, `leading`
for a glyph), `<MenuToggleRow>` (a checkbox), `<MenuRadioGroup>` (a mutually-exclusive
set), or `useMenuItem` + `getItemProps()` on whatever the row
already renders. Both row primitives share one metric — `px-3 py-1.5 text-xs` —
so a menu holding both kinds reads as one list. A native form control inside a
menu is the exception and stays a focus ISLAND (`region: "widget"`: skipped by
roving, reachable by Tab) — `PanelTextSizeRow`'s stepper, `SelectionColorPopover`'s
`<input type="color">`. CI: `menu-row-registration-census.test.ts`, allowlist
EMPTY.

**`onMouseDown`+`preventDefault` is NOT how a menu row fires.** It was there to
land the action before the retired hand-rolled click-outside closer, and it is
what made those rows unreachable from the keyboard on top of the swallow:
`MenuProvider`'s container already fences mousedown, and `useMenuDismiss` listens
for a mousedown OUTSIDE the container, so a plain `onClick` inside one cannot be
beaten by a dismissal. Closing is the MENU's job — `AnchoredMenu
closeOnInsideClick` forwards to `MenuProvider closeOnActivate`, which is what
makes the KEYBOARD path close too (the controller activates a row by calling its
handler directly, so there is no click to bubble). A row that must survive
repeated activation passes `keepMenuOpen`, which suppresses both halves.

The sticky-bar topbar kebabs (`ExternalChangeBadge`, `CollabStatusPill`) are the
reference wiring for the body-portal case — see the **Top bar** portal rule below.

**A panel-header dropdown must be portaled too, and for a second reason: the
clip.** `Panel`'s wrapper is `overflow-hidden`, so an `absolute` dropdown laid
out inside it is not merely trapped in a stacking context — it is *cut off at
the panel's box*. A docked band clamps to `MIN_BAND_PX` (140), which leaves
~110px below the header, so any menu taller than that loses its last rows
**unreachably**: they render outside the clip with nothing to scroll. This was
OutlinePanel's hand-rolled `absolute … z-30` kebab (task 180), the last one;
every panel-header kebab now goes through `ItemMenu panelHeader`.

**Checkbox/toggle rows use `<MenuToggleRow>`** (`src/components/menu/`) — one
row implementation for MenuBar's ViewMenu and every panel kebab: label left,
accent ✓ right, `aria-checked`, registered via `useMenuItem` so arrow-nav and
the roving highlight come for free (`disabled` + `hint` for a greyed, inert,
explained row). It is `menuitemcheckbox` — an independent toggle. **A pick-ONE
set renders through `<MenuRadioGroup>`** (task 770): hand it the options and ONE
`value`, and every row is `menuitemradio` inside a `role="group"`, checked iff it
equals `value` — the ¶ block-type rows, divider width, View Active / Archives /
All, Bibliography's Cited-only / Full pair, Citations' package and style groups.
The role is derived from the input's shape, not remembered: the block-type and
divider-width sets once shipped as checkboxes because nobody spelled the role.
`menu-radio-census.test.ts` fails a `<MenuToggleRow>` checked by equality or
given a `role` by hand. Both roles carry `aria-checked`; only the role tells a
screen-reader user whether the row's siblings move with it.
Closing stays the caller's business (MenuBar's Display rows close from inside
their own `onToggle`); pass `keepMenuOpen` inside `ItemMenu`, which otherwise
dismisses on activation — a run of independent toggles should not close the menu
after each one, where a radio set is one decision and should. A row that needs a
decorative glyph before its label (Search's per-scope colour dot) passes
`leading`; state stays on `aria-checked`, so the extra node is `aria-hidden`
decoration.

**A trigger button that opens a menu is `<AnchoredMenu>`** (`src/components/menu/`),
not a `useState` + `getBoundingClientRect` of your own. `MenuProvider` owns the
OPEN menu; `AnchoredMenu` owns the button that opens one — open state, the anchor
rect, the `trackAnchor` re-read, the `excludeRefs` entry that makes the trigger a
real toggle, `aria-haspopup`/`aria-expanded`, the surface chrome, and the
`maxHeight` clamp (on by default). Callers supply the button's CONTENT as a
function of `open` and the rows as children (or a `({ close, anchorRect })`
render prop); `closeOnInsideClick` is the opt-in for opaque children that can't
call `close` themselves (`ItemMenu`). Non-interactive chrome is `<MenuSeparator>`
/ `<MenuSectionLabel>` — the divider and the small uppercase caption, previously
copied as class literals into ten and seven places respectively.

**A trigger that cannot BE that button** (the ⚡ bolt — an in-scroll pane-overlay
portal; the grab handle; the heading lozenge's type chip — NodeView DOM; a
hand-rolled toolbar trigger) takes the same contract piecewise from
`menu/menu-trigger.ts`, which `AnchoredMenu` itself consumes: `useMenuTrigger`
(element in state + ARIA props), `menuTriggerAria(role, open)` to spread, or
`paintMenuTriggerAria` for vanilla DOM. Its element goes into the provider's
`excludeRefs` and its activation is `open ? close : open` — otherwise the
capture-phase click-outside closes on the press and the click re-opens, a
remount where the user asked for "close" (task 992). Never hand-spell
`aria-haspopup="menu"`; `menu-trigger-census.test.ts` fails it. A trigger greyed
while its menu is open closes the menu on that edge and does not reopen it when
the grey lifts (`useCloseOnDisabledEdge`, tasks 1369 and 1563): `AnchoredMenu`
does this for `triggerDisabled`, and the census requires it of any other trigger.

Why the shell exists, given the primitive already did (task 143): `ItemMenu` had
folded onto `MenuProvider` and hard-codes a kebab trigger, so a "+" button, a
horizontal kebab and a "More ⌄" chip each re-derived the plumbing above — and
each dropped a *different* guard. The omni filter menu's trigger is pinned to the
BOTTOM of its strip and set `top = rect.bottom + 4` with no flip and no clamp, so
on a short viewport its "Display" rows rendered below the fold, unreachable;
the "+" menu flipped off a hard-coded `POPUP_H = 28 · n + 8` estimate; Search's
scope menu had no flip in either axis and no menu semantics at all. None
repositioned on resize; none closed on Escape. CI now greps for the shape:
[anchored-menu-guardrail.test.ts](components/menu/__tests__/anchored-menu-guardrail.test.ts)
censuses every DECLARATION (not file — `HeaderAddDropdown` and the migrated
`ItemMenu` were siblings in one file) that positions a shadowed `fixed`/`absolute`
surface, in both silos and in both the className and inline-style forms.

**A menu is anchored by a rect OR by CSS** (task 181), and for a release the
census only knew the first. A dropdown written `absolute right-0 top-full mt-1 …
shadow-lg` reads no rect at all — the browser anchors it to the `relative`
wrapper by layout — so six of them sat in `src/` while CI reported green,
including `PanelThemePicker` at `z-[9999]` (the literal value of
`DROP_INDICATOR_Z`, the exact collision `ItemMenu`'s migration comment says it
was moved off) and `CardKindDropdown`, which lived in the very file whose
`ItemMenu` had already migrated. Declaration scoping caught the
file-vouches-for-itself failure; the narrow anchor signal let the site through
anyway. Both halves of a guard have to hold.

So the reach of the census is: **any absolutely-positioned shadowed surface
offset from its anchor's edge** — the `*-full` family, an `absolute` + `mt-`/`mb-`
gap, or the inline `top: "100%"` form. Deliberately *not* "any conditionally
rendered positioned surface", which would sweep in every dialog and drag ghost
and turn the allowlist into a filing cabinet. The panel silo is drained; the
listed entries are one float shell, two Library-silo holdouts, and three named
CSS-anchored follow-ups (the Fonts-dialog combobox, the library pod's add menu,
and the ⋯ menu's hover sub-menu) — each with a stated reason it is a
different job from swapping the shell.

**A menu is a menu whatever it is ANCHORED to, and whatever paints it** (task
459). Both censuses discovered their population from a MECHANISM — the anchored
one from a rect read or a CSS edge offset, the surface one from a
`<MenuProvider>` mount — and a floating command surface can be one without using
either. Four were, each in its own chrome vocabulary. The **slash popup** is
anchored to a CARET rect (`view.coordsAtPos`), so it was invisible to both, and
shipped bare `rounded` = **4px** where every other menu is 8, `--edge-subtle`
where menus use the pod grey, and Tailwind's stock `shadow-md` where they use the
pod halo — a seventh vocabulary, on the surface a user opens most often.
`NodeEditPopover` took the POSITIONING primitive and not the SURFACE, so the
anchored census read it compliant while `.math-popover` / `.figure-popover`
painted `--panel-bg` plus a literal `0 4px 16px`; `.label-ref-popover-dropdown`
and the dead `.footnote-editor-popup` author their chrome entirely in
`globals.css`, where there is nothing in the TSX to grep at all.

Three things follow, and they are the shape of the rule rather than three fixes:

- **One population, two questions.** The population, the three surface signals
  and the per-entry CLASSIFICATION live once, in
  [_menu-census.ts](components/menu/__tests__/_menu-census.ts); the anchored
  census asks who POSITIONS by hand and the surface census asks who PAINTS by
  hand, of the same list. A menu whose PLACEMENT is a stated holdout is no longer
  exempt from the SURFACE question — `FontPicker`, the ⋯ menu and its
  Commands sub-menu, the library pod's add menu, and both Library-silo kebabs had
  each sat on the placement allowlist for a release with their chrome censused by
  nothing.
- **`.menu-surface` IS the shadow.** The anchored census's SHADOWED signal was a
  proxy for "this paints a surface", and it broke exactly when the surface was
  done RIGHT: adopting the shared class leaves no shadow in the TSX, so the whole
  declaration fell out and its hand-rolled placement went unowned *as a reward*
  for fixing its chrome. The class counts as a shadow.
- **A CSS rule that paints all four axes IS a surface.** The stylesheet leg the
  anchored census's own note declined: seven rules repo-wide state background +
  border + radius + shadow, and each must read `--menu-*` or be allowlisted with
  a reason. A looser detector (any shadowed rule) would sweep in every card and
  pod, and the allowlist would become the filing cabinet this doctrine forbids.

Nothing on either allowlist may be there because "it looked like that before".
The one surface whose look is genuinely its IDENTITY is `LabelRefPopover`'s outer
shell — and its inner option LIST is a different surface, which took the menu
tier: an exemption covers the shape it justifies, not the file it lives in.

#### A command surface RENDERS its verdict — greyed, never hidden

Every surface that offers an action asks the registry row's `applies()` and
paints the answer: the grab menu per row, the lightning grid per cell, and —
since task 398 — the **slash popup**, whose rows carry the same verdict its
Enter/click commit refuses on.

- **Greying beats hiding.** A command that VANISHES reads as "Virgil doesn't
  have `\section`"; a greyed one reads as "not here." Same reason
  `MenuActionRow` renders a real disabled `<button>` (`text-ink-faint
  cursor-not-allowed`) rather than dropping the row.
- **A greyed row says why — on every row kind** (task 998). `MenuActionRow` and
  `BarStatusMenuRow` take `disabledReason` (and derive `disabled` from it); the
  registry rows take `verdictOf(...).reason`. All render it through ONE door,
  `menuRowReasonProps` (row hint + `aria-description`). A row's advertised
  chord (`MenuActionRow shortcut=`) is the constant its binding MATCHES
  (`matchesPortableChord`), never a hand-spelled copy. CI:
  `menu-disabled-reason.test.tsx`. The same holds for EVERY advertised chord
  (task 1376) — a `useHint({ keys })` / `iconHint({ keys })` / `<Kbd keys>` /
  `shortcut=` naming a ⌘/Ctrl chord passes a CONSTANT that a binding matches
  (`matchesPortableChord`, or `chordPress` for a window-level binding, which
  also swallows a held chord's auto-repeat). CI: `portable-chord-census.test.ts`.
- **A row's key verbs are announced by the primitive** (task 1362). The keys a
  row answers to — its `letter` + `letterAliases` (only in a `letterShortcuts`
  menu), `Delete Backspace` for a `remove` verb, a `MenuActionRow shortcut=`
  chord — reach AT as the row's `aria-keyshortcuts`, DERIVED in `useMenuItem`
  (`menuKeyShortcuts`, `ariaKeyShortcut`) from the same registration the
  controller honours; a greyed row announces none. No menu spells the
  attribute itself. The VISIBLE hint (the registry list's letter, `<Kbd
  decorative>`) is `aria-hidden`, so it stays out of the row's name ("Archive",
  not "Archive A"). CI: `menu-key-shortcuts-announced.test.tsx`.
  **A registry row's key verbs belong to the ROW** (task 1538): a card row
  whose painted `letter` is a glyph rather than a typeable key (Delete's "⌫")
  declares the keys it answers to as `keyAliases` on its registry row, and
  every surface builds rows through the one `decorateCardRow`, so the grab
  menu and the ⚡ panel bind the same keys their shared hint paints. No view
  keys behaviour on a row id. CI: `card-row-key-verb-census.test.ts`.
  **A card row's click re-asks its gate** (task 228): `decorateCardRow` takes
  a commit `{gate, dispatch, onRefuse?}`, builds the CLICK-time ctx from `gate()`,
  and asks `actionGate(row, ctx)` before `dispatch` fires — so a card click
  holds every gate slash/typed hold through `runAction`, and a verdict that
  flipped since paint refuses. The grab menu closes on refusal; the ⚡ panel
  stays open and repaints the grey. CI: `card-row-commit-gate.test.tsx`.
- **One grey, one red — stated once** (task 967). Every `<Menu>` row
  (`MenuActionRow`, `MenuToggleRow`, the grab/lightning `MenuItemsFromRegistry`
  list) takes its disabled ink, destructive tone (`text-danger` +
  `hover:bg-danger-soft`), body ink and roving background from
  `src/components/menu/row-tone.ts`; separators are `<MenuSeparator>`. Rows keep
  their own METRICS. CI: `menu-row-tone-census.test.tsx`.
  **The rule reaches every menu, not just the primitive's folder** (task 986):
  any row or cell a consumer registers with `useMenuItem` — MenuBar's View rows,
  the tab-plus and status-pill menus, the heading picker, the lightning grid —
  paints roving / disabled / danger through `row-tone.ts`. The lightning
  FORMATTING GRID uses the cell variant `menuCellToneStyle` (roving > applied >
  rest; disabled = the row's `--ink-faint` + `not-allowed`, no dimming opacity),
  so a greyed icon cell and a greyed card row in the same open menu are one
  grey. "Applied" (a toggle cell that is ON) is the `--control-selected-tint`
  / `-ink` chip — the toggle-"on" palette of "Buttons", never the hover token
  (task 1352) — and a toggle cell ANNOUNCES it: `menuitemcheckbox` +
  `aria-checked`, read off its registry row's `toggle` + `makes`. The grid→list break is a plain `<MenuSeparator>`. Every grid cell — the nested-menu triggers ¶ and text-colour included — renders through the ONE cell shell (class, height, tone over the whole cell); a bespoke cell's trigger is a bare occupant, and its glyph sits in `GRID_CELL_GLYPHS` at the grid's one type metric (task 1693). The tone leaves the resting background UNSET — an inline `transparent` beats `.hover-on-light:hover`. The census's
  population is derived (every file importing a `menu/` module).
- **Roving navigation skips the greyed rows**, so the selection can only ever
  sit on something Enter can run — and the arrows are INERT rather than looping
  when every row is greyed.
- **Activating a disabled row does nothing at all.** For the slash popup that
  is load-bearing rather than cosmetic: the popup used to delete the typed
  `\name` before the action was ever asked whether it applied, so a refusal ate
  the user's characters. A refusal must leave the document byte-identical.
- **The verdict is about the RECORD, not just the machinery — and it SAYS why**
  (task 695). A card-scoped action (a suggestion's Apply, say) must ask whether
  THIS record can answer the verb, not merely whether the feature is switched
  on: the two are different questions, and answering only the second renders a
  live control over an action that returns early and changes nothing. Derive the
  disabled state from the SAME predicate the action bails on — never a second
  condition written out in the component, which is how a button and its action
  drift apart — and put the reason where the user reads it: a `title` on the
  control plus one muted line beneath it. A disabled control with no reason is
  the same silence one step further back.
- **A registry row's grey says why, from the gate** (task 968). Surfaces paint
  `verdictOf(row, ctx)` (`action-registry.ts`), not bare `applies()`: the same
  state, plus the REASON named by walking the same gates — the pen, the host
  (the Reader's read-only mount), the selection-mode gate, then the row's own
  base (`ActionSpec.refusal`, built from the very predicate its `applies()`
  reads; else a generic kind / container refusal). The words live in ONE table,
  `refusalPhrase` (`src/lib/actions/refusal.ts`) — a surface never writes its
  own. Rendering: a grab/lightning LIST row puts the reason on `data-hint` +
  `aria-description` (a native disabled `<button>` still gets `pointerover`,
  so the hint shows); a lightning GRID cell keeps its title as the name and
  hints "Title — reason"; a slash row shows it as a muted right-hand suffix
  (the popup widens while any row is grey) plus the hint. A read-only reason
  outranks a row's own refusal: a whole-menu grey must explain itself.

### Z-index ladder

The float/menu tiers are named constants in `src/floats/float-policy.ts`
(one SSOT, pinned by `float-policy.test.ts`); the modal/tooltip tiers were
formerly bare literals and now join them. Derive from a symbol, never a magic
number. Full ladder, low → high:

| tier | z | constant |
| --- | --- | --- |
| content / editor prose | 0–99 | (local) |
| in-scroll margin trigger (⚡ bolt, grab handle — under the pod caps 30/31) | 20 | `IN_SCROLL_MARGIN_TRIGGER_Z` |
| below-panel chrome (dock-target outline; Stack icon + strip) | 999 | `DOCK_OUTLINE_Z`, `STACK_CHROME_Z` (= `FLOATING_PANEL_Z_BASE - 1`) |
| floating (undocked) panel — a DOCKED pod never carries it; inside the sticky band frame (z 30) the local ladder is pod 0 < bins 20 < resize grips 25 (task 1416) | 1000 | `FLOATING_PANEL_Z_BASE` (docked: `DOCKED_POD_Z` / `OMNI_BIN_SLOT_Z` / `BAND_GRIP_Z`, `editor-layout/constants.ts`) |
| card-lift source outline | 1100 | `LIFT_OUTLINE_Z` (= `FLOAT_Z_BASE - 100`) |
| resting margin trigger, fixed (pending-change pill) | 1199 | `RESTING_MARGIN_TRIGGER_Z` |
| float layer (popped cards, lift overlay) — BOUNDED band | 1200–1204 | `FLOAT_Z_BASE` … `FLOAT_Z_MAX` (via `cardFloatZ`) |
| draggable tool window (`SystemDialog variant="draggable"`) | 1205 | `DRAGGABLE_DIALOG_Z` (= `FLOAT_Z_MAX + 1`) |
| corner toast stack (Library `Toaster`) | 1999 | `TOAST_Z` (= `OPEN_CHROME_MENU_Z − 1`; task 1381) |
| open chrome menu (`<Menu>` CHROME_Z, sticky-bar dropdowns) | 2000 | `OPEN_CHROME_MENU_Z` |
| inline title-edit overlay + input | 2001–2002 | `INLINE_EDIT_OVERLAY_Z`, `INLINE_EDIT_INPUT_Z` |
| drag ghosts (strip-button ghost, clamped HTML5 ghost, inline-atom ghost) | 9998 | `DRAG_GHOST_Z` (= `DROP_INDICATOR_Z - 1`) |
| drop-mode indicator | 9999 | `DROP_INDICATOR_Z` |
| modal scrim + centered dialogs | 10000 | `MODAL_SCRIM_Z` |
| hint / tooltip bubble | 10010 | `HINT_Z` |

`HINT_Z` has no TS consumer — the only site is the `.hint-bubble` CSS rule
(CSS can't import TS), which reads the `--hint-z` var; `--float-z-base` does the
same for the float band and `--drag-ghost-z` for the inline-atom ghost. (The
block lift's `.lifted-text-overlay` stays on the float band even in ghost mode:
the same element flips to a popout card mid-gesture.) Those `:root` vars are the ONLY CSS spellings of a rung,
and `float-policy.test.ts` pins each to its symbol.

**Enforced by census, not by list (task 793).** `z-literal-census.test.ts` walks
every non-test `.ts`/`.tsx`/`.css` under `src/` and fails on any bare z-index
≥ 100 — `zIndex: 999`, `style.zIndex = "99999"`, `z-index:9998` in a cssText,
`z-[9999]` — outside `float-policy.ts` and a short allowlist whose every entry
states why it is local stacking, not a rung. A new overlay names its rung here
and in `float-policy.ts`; it does not re-type 9999.

## Drag

**Never call `e.dataTransfer.setDragImage` yourself.** An HTML5 drag hands its
visual to the OS, which then tracks the cursor anywhere — including up into the
browser/OS title bar, where the image vanishes, the cursor flips to "no-drop",
or the drag reads as a window tear-off. None of that is controllable from the
page. So a drag source that wants a preview goes through
`attachClampedDragGhost` (`src/lib/drag-ghost.ts`): it suppresses the native
preview with a 1×1 transparent image, portals a `position:fixed` ghost onto
`document.body`, repositions RAF-coalesced on document `dragover`, and clamps
to the viewport so the ghost can ride over the Virgil bar but never into
OS-controlled space. `buildTextDragGhost` is the token-backed builder for the
label pill, so no surface re-authors that chrome. CI (`drag-ghost.test.ts`)
greps both silos and fails on any raw `.setDragImage(` outside the SSOT.

**A ghost's lift and layer are the door's, not the caller's** (task 817).
`attachClampedDragGhost` stamps every ghost it attaches through
`stampDragGhostLayer` — `DRAG_GHOST_Z`, `pointer-events:none`, and
`filter: var(--shadow-drag-ghost-filter)` — whatever the builder returned
(a text pill, a cloned Library row or tab); the pointer-driven strip-button
ghost calls the stamp directly. `buildTextDragGhost` has no `shadow` option:
the token is authored in `filter:` form, so a free-text `box-shadow` knob
could never have taken it, and seven ghosts had drifted to five lifts (one
of them the floating-panel `--shadow-float`). The census in
`drag-ghost.test.ts` fails on any `box-shadow:` / `.style.boxShadow =` /
`.style.filter =` in a ghost-building file, and on any TS reader of the
token or `DRAG_GHOST_Z` besides the door.

Stated honestly, the enforced invariant is "*if* you set a drag image it goes
through the SSOT" — not "every drag has a custom ghost." The library
column-header reorder (`LeftList.tsx`) is a real HTML5 drag source that keeps
the native preview; it drags a small button and carries no identity, so it is a
judgment call the guard is structurally blind to, not an enforced exemption.

Three categories.

1. **Anchor drag** (paragraph-level reanchor). This no longer flows
   through native HTML5 DnD — paragraph-level re-anchor now runs through
   the drop-mode controller (the card/float drop button + the folded
   margin pin both call `beginCardDropGesture`), classified+applied by the
   shared `textObjectSideReanchorSpec`. The per-panel anchor MIMEs
   (`MIME_REPORT`/`MIME_NOTE`/`MIME_TODO`/`MIME_ARCHIVE_ANCHOR`/`MIME_CUT`/
   the Revisions MIME) are gone. `MIME_MARGINALIA_MOVE` remains only as a
   legacy `ANCHOR_DRAG_TYPES` member. Drop indicator: the drop-mode bar
   (`drop-mode/Indicator.tsx`) — a 2px gap line between blocks, a paragraph-
   side bar, an inline caret bar, or a tall vertical bar (expex), painted in
   `--insertion-bar` at `DROP_INDICATOR_Z`.

   **One insertion-bar colour (task 774).** Every "your drop lands here" bar —
   the drop-mode content bar, the panel/strip button bar (`drag-drop.tsx`),
   the paper-tab bar (`PaperDropIndicator.tsx`) — reads `--insertion-bar`,
   which derives from the user's `--drag-highlight` preference. Never
   `--accent-blue` (selection-state chrome) or `--accent` (brown), and never a
   hex fallback on the token. A floating bar takes `DROP_INDICATOR_Z`, not a
   neighbouring literal.
2. **Inline insert drag** (text-only). MIMEs:
   `MIME_CITATION`, `MIME_ARCHIVE`, `MIME_FOOTNOTE`. Ghost: white pill
   with ellipsis text. Drop indicator: ProseMirror native cursor. Of
   these only `MIME_CITATION` has a live producer today; the other two
   are deliberately armed readers, and which is which is stated as data
   in `DRAG_MIME_PRODUCTION` (`src/lib/marginalia.ts`) rather than in a
   comment beside the reader — see **A drag MIME states whether anyone
   writes it** below.
3. **Card-merge discriminator** (`MIME_BIB_MERGE`). A bib-entry drag
   carries this *alongside* `MIME_CITATION` so a merge target's drop
   ring lights only when the drop would actually merge. Rule: **a drop
   ring must gate on a type the drop handler will accept** — `dragover`
   can read `types` but not `getData`, so when one MIME serves two
   payloads, split it rather than lighting a ring the drop rejects.

Drop targets get a 2px **solid** amber ring (`--ring-drag-target`)
plus a 12% wash of it (`--fill-drag-target`) — universal across tab,
row, list and card drops. One speller: `src/lib/drop-target-style.ts`
(`dropTargetOutline(active)` for tabs/rows/regions; `DROP_TARGET_RING_SHADOW`
as a box-shadow LAYER for a card, whose shadow `themedCardStyle` owns).
The one dashed variant is the whole-window file-drop zone (`DropZone`,
3px, its wash on the label overlay). **`--accent` is never a drop-target
colour** — it is the user-overridable link/selection accent, so a ring
off it recolours drop targets when the user re-themes
(`drop-target-style-census.test.ts`, task 2026-12-08-1731).

**A drag MIME states whether anyone writes it** (task 590). A custom
`application/x-virgil-*` type is half a contract — a producer that calls
`setData` and a reader that calls `getData`. Delete the producer and the
reader keeps type-checking, keeps rendering, and keeps *looking* live; the
only record of which half survives used to be a comment beside the reader,
and those comments rot in the one direction that matters. `StackIcon`'s said
"today the only live HTML5 producer is `MIME_TEXT_INSERT`" for three months
after the last `setData` for it was deleted, and the handler it described
would have corrupted a multi-block payload if revived.

So each surviving MIME declares `produced: true | false` (plus, when false,
*why the reader is kept*) in `DRAG_MIME_PRODUCTION`
(`src/lib/marginalia.ts`), and a census checks the declaration against the
repo's actual `setData` call sites. `produced: false` is not a defect —
`MIME_MARGINALIA_MOVE` and `MIME_FOOTNOTE` are deliberately armed readers
that close the moment their gesture returns. The rule is that a MIME must
have a READER outside the constants module, and that the deliberateness is
written where the check can see it. **Adding a new drag MIME means adding its
row.**

**A CARD's drop halo is a layer of its inline `box-shadow`, never a class**
(task 508). A `PanelCard` root's `box-shadow` has exactly one owner —
`themedCardStyle` — and an inline declaration beats every stylesheet rule, so
a `ring-*` utility handed in through `extraCardClass` paints nothing at all
(Tailwind's `ring-*` IS a `box-shadow`). The card states the FACT with
`isDropTarget` and the primitive composes `0 0 0 2px var(--ring-drag-target)`
ON TOP of the ambient lift — the ring is a transient state *about* the card,
not a replacement for its elevation. `--ring-drag-target` therefore has no
Tailwind alias: it is read as an inline value. The hover/selected attention
ring is an `outline`, a disjoint property, so all three compose.

## Stack (visual clipboard)

The Stack lives at the bottom-left of the window: a quiet labelled button
(stacked pages, "Stack") in the gutter's own ground, opaque so it covers what
scrolls under it, backed by a body-portaled strip that opens on click. The tool
gutter reserves room for it below its last row and dissolves its lists before
they reach it, so it never sits on the list. Items in the strip are compressed
cards showing kind label, 5-line summary, X-to-remove, and relative date.
Geometry is exported once and read by every consumer — `STACK_ICON_WIDTH`
/ `STACK_ICON_HEIGHT` / `STACK_INSET_*` from `StackIcon`, `STACK_THUMB_W` / `STACK_THUMB_H` from
`StackThumbnail` (the strip's width budget reads the same thumb width it lays
out).

Z-index: `STACK_CHROME_Z` on the float-policy ladder (= `FLOATING_PANEL_Z_BASE
- 1`, the below-panel chrome tier shared with `DockOutline`) so a dragged float
visually lands on top of the icon — never a hand-typed number. The StackIcon
paints a blue ring (`#2563eb`) while a drag is hovering it (populated via the
`useStackDropTarget` module signal).

The strip surface is two tokens (task 860): `--stack-strip-bg` — a LIGHT
warm-black tint over the canvas, no backdrop blur — and `--stack-strip-hint`
(body ink) for the empty-state sentence. The hint must be legible on the
COMPOSITED band (≥ 4.5:1); light-on-dark ink here was chosen for a dark 0.82
band this section once documented but the code never shipped, and read ~1.4:1.

## LaTeX comments

A `%` comment is always on screen when the View menu says so, and it must read
as a note to yourself, not as paper. Three things do that: the chrome font, a
warm wash derived from `latexCommentColor`, and a `%` hanging left of the text
edge, so the words stay on the paper's column. No coloured bar and no mono
italic: those made it the loudest thing on the page. The grab area for
node-selecting the whole comment is the wash's left edge, `.latex-comment-handle`.

## Editor inlines

Eight kinds, each with its own token group:

- Footnote marker (superscript red), citation (warm-yellow brackets),
  LaTeX comment (warm wash, hanging %), comment Mode B (sky underline), inline
  math (purple KaTeX glyphs — `--math-color`, live since task 326; this
  line described the intended look for a year while the rendered math
  inherited the body ink), AI request marker (sky star), suggestion mark
  (amber highlight), linked anchor (invisible until hover).

Selection-from-card on inline atoms is per-atom and reads
`--link-anchor-color` (the card's own accent), never the drop-target amber:
a footnote marker takes a 1.5px ring, a citation locks its native yellow wash
on. (This paragraph claimed "2px ring in `--ring-drag-target`" until task 508
went looking for that token's consumers and found it had none here — the rule
in `globals.css` has read the accent for as long as it has existed. Corrected
in place rather than left standing: prose naming a token as a consumer is how
the next author re-mints a Tailwind alias for it.) On Mode-B linked spans:
kind-specific tint via `--link-anchor-color`. On Mode-A paragraph anchors:
subtle left-border stripe.

**An ARCHIVED card draws none of it** (task 497). Archiving is where a card
goes when the user wants it out of the way, so its whole in-document presence
goes with it — the margin marker, the Mode-B wash and tint band, the Mode-A
rail, and the hover / selection washes it would otherwise paint when touched
from *View Archives*. Only its own row in the Archives list still highlights.
The `linkedAnchor` mark stays in the document untouched (it is the anchor a
restore needs), so this is one attribute and one CSS rule, never an edit:
`.linked-anchor[data-anchor-archived="true"]` zeroes `--link-anchor-color` and
forces `background: none` — and that rule must stay AFTER every other
`.linked-anchor` background in `globals.css`, because the tint band carries an
`!important` of its own and source order is what resolves the tie. The rule is
stated once in `src/links/_shared/archived-anchor-chrome.ts`; see docs/agents/laws/editor-geometry.md
("The chrome half").

### The spelling squiggle (task 518)

`.spell-error` — a red wavy `text-decoration` in `--danger`, with
`text-decoration-skip-ink: none` so the wave stays continuous under descenders
(an interrupted wave reads as two words).

Three decisions worth keeping:

- **A decoration, not a mark.** It is a VIEW ([docs/agents/laws/transient-state-is-never-document-content.md](../docs/agents/laws/transient-state-is-never-document-content.md)), so it never enters history, never arms the
  autosaver, and is never captured when the paragraph is archived.
- **`text-decoration`, not a background or a recoloured word.** It has to
  compose with every mark the prose already carries — bold, italic, a colour, an
  anchor band — without disturbing any of them, and an underline is what a
  reader already recognises. The word itself keeps its own ink.
- **`--danger` without a destructive action behind it** is the one exception to
  the destructive/alarm family's rule, and `text-decoration` is what keeps it
  honest: nothing here is a control, nothing is about to be destroyed, and the
  red is on the *underline* rather than on the user's words.

**One underline, never two.** The plugin that paints the squiggle is the plugin
that turns the BROWSER's spellcheck off for that surface — see
`spellcheck-policy.ts`, whose three claims (`NEVER_SPELLCHECK_*` = "a squiggle
here would be nonsense"; the `<body>` attribute = "the user turned checking
off"; `VIRGIL_CHECKED_ATTRS` = "Virgil underlines this surface") are the whole
vocabulary for who marks a misspelling. If Virgil's dictionary fails to load the
surface is handed BACK to the browser rather than left with no checker at all.

**Spelling underline — telling Virgil's from the browser's (task 806).**
Virgil's squiggle is a thin, CONTINUOUS wavy line in `var(--danger)` (`.spell-error`
in `globals.css`); Chrome's is a red DOTTED line, and a green/blue one is a
grammar check. Virgil has no grammar check at all. A Virgil-checked surface
declines the browser from its FIRST render (not after the dictionary arrives), so
a dotted line on the main text or a card body means the dictionary failed and the
surface was handed back. The Display menu's "Check spelling" row is the one
control for both checkers, and its hint says so.

**The correction menu** is the `MenuProvider` family's rect-anchored form, opened
by the CONTEXT MENU over a flagged word (a plain click still just places the
caret) and offering up to six suggestions plus two named "add to dictionary"
doors — this paper's, and the writer's own. Suppressing the native context menu
is defensible only there, because that surface has already declined the
browser's checker and its menu carries no spelling entries to lose.

## Margin chrome

The editor's left padding (`--editor-pl`; its shipped default is
`DEFAULT_EDITOR_MARGINS.left` in `src/lib/editor-margin-defaults.ts`, read from
`useViewPrefs.defaults.json` — never restate the number here, task 1774) houses two
shared chrome columns, expressed as CSS variables in `:root` so every
consumer reads the same source. **They are ONE lane, resolved outboard →
inboard** — the chevron column places first and the grab handle takes what
remains inboard of it (task 526; the left margin's reading of the rule the
right margin already states, docs/agents/laws/editor-geometry.md → "The ordering half"):

- `--margin-col-chevron` (default `-44px`) + `--margin-col-chevron-width`
  (default `14px`) — fold chevron column for headings and the SOURCE POD.
  Consumed by the ONE shared `.margin-fold-chevron` rule both renderers carry
  (task 830: heading + source pod are one control — shared class, `focus-ring`,
  and a stable `aria-label` + action-worded hint + `aria-expanded` from `foldChevronAttrs` in
  [src/lib/fold-chevron.ts](src/lib/fold-chevron.ts); the kind classes
  `.heading-fold-chevron` / `.source-pod-fold-chevron` keep only `top` and
  read-only visibility; the heading's per-level centering subtracts
  `var(--margin-col-chevron-width) / 2`, never a typed half-width), and read
  back per block by JS in
  [src/text-objects/block-frame.ts](src/text-objects/block-frame.ts)
  (`BlockFrame.chevronRight`) so the handle lane can RESERVE it. Reserved per
  ROW and gated on the block's KIND (`FOLD_CHEVRON_NODE_TYPES`), so a prose row
  — which renders no chevron — keeps its full halo.
- `--margin-col-label` (default `52px`) — the **block-label column**: Title,
  Author, Date, a heading's type and `\label`, a figure's and an example's
  label. It sits outboard of the chevron, right-aligned, so labels stay off the
  paper and out of flow. See "Block labels" below. Its WIDTH is one token,
  `--margin-label-col-width` (`--editor-pl` less this inset less
  `--margin-label-outboard-gap`, default `8px`), declared on the side-mode
  pod's `.tiptap` so it substitutes `--editor-pl` where the labels sit; every
  side label reads it rather than re-spelling the calc.
- `--margin-col-handle-inset` (default `22px`) — the narrow-viewport
  **floor** for handle placement (`editorColumnLeft − this`), below which a
  deeply-indented block's handle won't be pushed off-screen-left. Read by JS
  via `getComputedStyle` in
  [src/lib/editor-geometry/viewport-frame.ts](src/lib/editor-geometry/viewport-frame.ts)
  (`frame.marginInset`) and applied in [src/text-objects/handle-layout.ts](src/text-objects/handle-layout.ts).
  **It is also the left edge of the grab-handle HOVER ZONE** — one expression
  (`handleLaneFloor`), because the zone that REVEALS a handle is exactly the
  lane a handle may OCCUPY. Before task 526 the zone was a private
  `contentLeft − 22 − 8` constant sized for a pre-halo, pre-em handle, so at
  the shipped defaults every `\section` heading's hit target already reached
  ~7px outside the strip that keeps the handle alive — and hovering it made
  the handle vanish.

**Every one of these tokens is read through ONE interpreter** —
`resolveMarginEm` in
[src/text-objects/block-frame.ts](src/text-objects/block-frame.ts) — which
knows the px / em / rem ladder and takes the token's SIGN POLICY as an argument
(`"signed"` for the chevron OFFSET, which is legitimately negative;
`"positive"` for every distance). So a token's **spelling is a free variable on
that ladder**: re-author `--margin-col-handle-inset` as `1.375em` and the JS
follows, no code change. Any other unit (`ch`, `ex`, `%`, `vw`, `calc(…)`) falls
back to the shipped value with a dev-only warning — never read as px (task 1445). Never hand-`parseFloat` a `--margin-*` property — `getComputedStyle`
returns the LITERAL `"1.375em"` and `parseFloat` answers `1.375`, a finite
positive number that passes any `> 0` guard and silently collapses the distance
(task 661). And where a token's geometry is relative to an element, read the
style, the origin and the em base from that SAME element — not from a
descendant that merely inherits it (task 662). Full doctrine:
docs/agents/laws/editor-geometry.md → "The one-interpreter half".
- `--margin-handle-gap` (default `0.625em`) — the **one uniform GAP** every
  margin affordance leaves between its RIGHT edge and its block's marker.
  em-based so it scales with the labeled text; resolved PER BLOCK in
  [src/text-objects/block-frame.ts](src/text-objects/block-frame.ts) against
  that block's font (`gapPx`), so every prose block shares one value and a
  larger heading font widens it proportionally.
- `--margin-track-width` (default `1.25em`) — the marker-column fallback step
  for a kind whose marker chrome could not be measured (see "Marker-left
  fallback invariant" below). It was also, until task 487, the step a
  **markerless container** took left of its first item's handle; a container is
  now placed by the COLUMN rule below instead, so this variable no longer
  governs any resting position.
- `--margin-handle-hit-pad` (default `calc(var(--editor-font-size) * 1.8)`,
  ≈ 1.8em) — the width of a grab handle's **hit/hover halo** (the
  `.text-object-grab-handle::before`): a wide, centered pad around the 12px
  dots so the target is grabbable even when the cursor occludes the dots.
  Scales with the editor font; clamped per-handle by `--margin-handle-hit-cap`
  (an inline override folding TWO bounds — half the distance to the nearest
  same-row handle, and the lane's outboard bound) so close nested handles don't
  overlap and no halo reaches into the chevron column or out of the hover zone.
  See "Grab hit/hover halo" below.

**Horizontal — measured marker-left + one uniform em gap.** There is NO
per-kind placement constant. Every margin affordance hugs the block's
MEASURED marker (`block-frame.ts` `markerLeft`):

> `affordance.left = markerLeft − gapPx − <its own width>`

so its RIGHT edge sits one `gapPx` left of the marker. `markerLeft` is
measured, never a guessed glyph width, per kind:

- **exampleBlock** → its `(n)` number (`.expex-number`) left edge.
- **exampleItem** → its `a./b.` marker (`.expex-item-marker`) left edge.
- **listItem** → the MEASURED left edge of the list's widest marker string
  (`text-metrics.ts` `measureTextWidth`, never a hardcoded bullet width),
  less a `0.25em` trailing-space allowance. The `::marker` pseudo isn't
  rect-able, so the string is measured rather than probed; where this build
  can't measure (SSR, a jsdom stub) the band MIDDLE (`li.left −
  padding-left / 2`) is the fallback. Anchor and ink are ONE number here
  (task 487 — see the COLUMN rule below for why the band middle stopped
  working as an anchor).
- **bulletList / orderedList** (markerless container) → **not an anchor at
  all**: a container OCCUPIES a marker column rather than hugging a marker.
  See the COLUMN rule immediately below. Where there is no column above it to
  occupy (a top-level list, or one inside a blockquote), it falls back to the
  ordinary markerless slot — its own content edge, the same slot a paragraph
  takes.
- **paragraph / heading / blockquote / codeBlock / titleField / framed
  atoms** (no marker) → the text `contentLeft`. (A text **selection** also
  anchors to `contentLeft` — it labels text, not a marker.)

The result: `⠿ (2) ⠿ a.` (example container left of the number, item left of
its marker) — same gap everywhere, and because markers are MEASURED + the gap is
em-based, a wide `(100)` marker or a font-size change can't break it. Floored
at `editorColumnLeft − var(--margin-col-handle-inset)` for narrow viewports.

**A container OCCUPIES its level's marker column (task 487, Gabriel's ruling:
"the outer grab handle should justify right under the bullet point above").**
The hug rule above is right for every block that HAS a marker and vacuous for a
markerless CONTAINER — a `<ul>` renders no glyph on its own row, so "one gap left
of nothing" was a step of an arbitrary token off its first item's anchor. On a
top-level list that step landed the two handles ~8px apart: one ~20px blob where
a press on the left of the item's box grabbed the LIST (task 483, measured live).

So a container's handle is **right-justified to the inner edge of the marker
column of the level ABOVE it** — the column its list hangs from, whose glyph sits
a row up and which is therefore empty on this row. For a nested list that edge is
the list's own border-box left (a nested `<ul>` fills its parent `<li>`'s content
box), so the handle lands directly under the parent row's bullet and the gutter
reads outward-in as a structural breadcrumb. A container with no such column
above it (a top-level list, one inside a blockquote) has nothing to occupy and
takes the ordinary markerless slot instead.

Two consequences worth stating, because they are the point rather than side
effects:

- **Non-overlap becomes STRUCTURAL.** Two levels sit in two different columns,
  so the two top-row handles are disjoint boxes by construction rather than by a
  separation constant. `block-frame.ts` decides which of the two anchor readings
  applies (`BlockFrame.columnRight`: a column to occupy, or `null` for "hug your
  own marker"), ONCE — never at a call site.
- **The list ITEM anchor had to become the measured glyph.** The band middle was
  always a stand-in for a rect the `::marker` pseudo doesn't give, and its
  justification ("the glyph stays in the band's right half") is a fact about a
  2em band, not about the marker: at the deeper band the ruling requires, the
  stand-in drifts steadily further left of the bullet and the item's handle
  detaches from the very thing it labels — toward the column the container now
  occupies. Where the string can be measured, the measurement is the answer for
  the anchor and the ink alike.

**The LANE, and the one thing chrome may never do (task 382).** The anchor
above says where a handle *wants* to be; it is not the only bound. Each handle
resolves a lane, `[floor … cap]`:

- the **floor** is the narrow-viewport clamp above — nothing goes off-screen;
- the **cap** keeps the handle's box clear of the row's `inkLeft`, the left
  edge of the leftmost DOCUMENT INK on that row (`block-frame.ts` resolves it
  alongside `markerLeft`, so the anchor and the boundary cannot disagree).
  Clearance is `gapPx × INK_CLEARANCE_FACTOR` — deliberately less than the full
  anchor gap, or the same-row separation below could never move anything;
- the **floor outranks the cap** when they conflict: an unreachable handle is
  worse than a tight one.

**Chrome never paints on the ink it labels.** Any pass that *moves* a handle
moves it **within the lane** — the cap outranks the spacing target, and
sub-target spacing is the documented degraded state. The same-row separation is
that pass, and since task 487 it has TWO of them:

- **inboard** (353/382) — each INNER handle is pushed toward a 24px target
  inboard of the one before it, bounded by its own lane's cap so a push can
  never walk a handle onto the bullet;
- **outboard** (487) — where the inboard push has run out of lane and the pair
  is still closer than `HANDLE_WIDTH + 6`, the OUTER handle gives way into the
  margin instead, bounded by the floor. This is what makes non-overlap a
  guarantee rather than a target: an inner handle can be pinned against its ink,
  but nothing on a row lies left of that row's own marker, so the margin
  outboard is free. The floor still outranks it.

Where the anchor is a heuristic rather than a measurement, the cap may be
tighter than the anchor — but for a list row it no longer needs to be: since
task 487 the measured marker string IS the anchor as well as the ink, so the two
are one number and there is nothing for a `min` to tighten. The heuristic
survives only where nothing can measure, and there a measurement may still only
TIGHTEN it, never loosen it.

**The list marker band is `2.5em`** (`.tiptap ul/ol { padding-left }`) — not a
typographic preference but the lane's width, and it has been widened twice by
the same argument. 1.5em → 2em (task 382): at 1.5em the everyday top-level list
could not hold both the separation target and a clear bullet, so the cap fired
on the common case instead of being the rare-case net. 2em → 2.5em (task 487,
Gabriel's ruling above): a container's handle now occupies the marker column of
the level ABOVE it, so the band has to hold the ITEM's handle **whole** rather
than merely leave room for a push. The fits-inequality, one row's worth of
geometry with the surplus as the seam between the two handles:

> `band > markerInk + 0.25em trail + var(--margin-handle-gap) + 12px`

For a `•` at the shipped 15.2px prose font that right-hand side is ≈30.6px
against a 2em band of 30.4px — 2em does not fit at all, and the deficit IS the
~4px overlap task 483 measured live. 2.5em = 38px, a ~7px seam. Changing it is a
layout decision for every list at every depth; the inequality is pinned as a leg
in `handle-marker-ink-clearance.test.tsx`.

**Marker-left fallback invariant (generalizable).** When a kind's marker
chrome can't be measured (a transient render before the NodeView mounts, an
unfaithful clone that stripped the span), `resolveMarkerGeometry` must fall back to
a position in the MARGIN — **left of content** (e.g. `contentLeft −
trackWidthPx`, the column the marker occupies) — NEVER to `contentLeft` itself.
A `contentLeft` fallback puts the handle at the text start, *right* of the
marker, dropping the dots onto the content (the backlog #49 symptom). The
deeper "no second handle" rule: a container's INNER body paragraph is NOT its
own grabbable text-object — only the container is. The `data-uuid` decoration
the hover scan keys on is suppressed for any `paragraph` whose parent is a
`DEFERRING_PARENTS` container (listItem / blockquote / codeBlock / exampleItem /
**exampleBlock**), so a single example's `(16)` body and a sub-item's `b.` body
never sprout a phantom handle on their text. That set is the SSOT in
`@/lib/anchor-uuid` (`isDeferredInnerParagraph`), shared by the mint resolve,
the backfill plugin, and the decoration walk so the boundary can't drift.

Two vertical policies, branched on `meta.chromeAnchor`:

- **`text-top`** (paragraphs, headings, titleField, blockquotes,
  codeBlocks, lists, listItems, exampleBlock, exampleItems,
  linkedRange) — the handle glyph's vertical center is pinned to the
  **optical (cap-band) center** of the block's first visual text line —
  `BlockFrame.opticalCenterY`, i.e. `opticalCenterY(lineTop, target, cs)`
  from [src/lib/text-metrics.ts](src/lib/text-metrics.ts), the ONE vertical
  door (it exports no per-term cap-top / cap-height read). Resolved through the
  canonical [src/text-objects/block-frame.ts](src/text-objects/block-frame.ts)
  `resolveBlockFrame()` so every affordance on a row reads the same numbers.
  A **container** (`bulletList` / `orderedList` / `exampleBlock`) resolves
  THROUGH to its first grabbable child's first line — its OWN first visual
  row, since a `<ul>` has no text line of its own. (Never anchor a container
  to its own `(n)` chip / wrapper metrics.) Works for any font / line-height
  — a heading at 1.75rem reads the same as a paragraph at 1.05rem.

  **Handles: the hovered item, plus a container ONLY on its own top row
  (task 425, superseding 394's "one handle per containing level").** Gabriel's
  rule: on the top row of a list you get two handles — the item's and the
  list's; on any other row you get one — the item's; and the same rule
  applies up and down the hierarchy. "Top row" is STRUCTURAL (the list's
  first ITEM, decided by the same first-grabbable-child chain the placement
  descends — `isTopRowOf` in `block-frame.ts`), not the first visual line,
  so a wrapped first item hovered on its second line still shows both. The
  visible set is therefore ≤2 by construction, never by a cap. Each handle
  still anchors at its OWN block's first visual line, at its own
  marker-derived X (394's placement, unchanged) — and under this rule a
  container's first line IS the hovered row whenever its handle shows, so
  the two-handle row is the one GENUINE coincidence the same-row separation
  and the ink cap below govern. To grab an outer list, go to its top row;
  hovering a deep row shows no list handle (394's "travel up the gutter with
  the handle alive" property is given up deliberately).
- **`block-top`** (texBlock, latexComment, displayMath, graphicsBlock,
  figureBlock) — handle sits a half-glyph below the wrapper's visual top
  edge. For framed visual kinds where there's no "first line of prose" to
  align with.

Adding a new TextObject kind requires no margin-chrome CSS and no placement
constant — drop a registry entry, set `chromeAnchor` (and `isSubObject` /
`parentKind` if it nests), teach `block-frame.ts` `resolveMarkerGeometry` how to
measure the new kind's marker (and its ink boundary) if it has one, and the
handle places itself on
both axes. Tune the visual globally by editing the `--margin-handle-gap` /
`--margin-track-width` / `--margin-col-handle-inset` CSS variables.

**Optical-center anchoring (generalizable chrome rule).** Any margin
affordance that labels a line of text — a grab handle or a marker —
centers its glyph on the text's *optical center* (`capBandCenterOffset` below
the line-box top — the cap-top offset plus half the cap height, from one
font-metric read), NOT on the line-box
top or the glyph cap-top. Anchoring to the line-box top (or `flex-start`
from it) leaves the affordance sitting low by ~half a cap-height, and the
error grows with font size. Read the Y from
`resolveBlockFrame(el).opticalCenterY` and center the glyph on it (an
absolute `top` plus `transform: translateY(-50%)`). (The drag DROP INDICATOR
does NOT optical-center: it takes its Y from the block box's top/bottom gap —
where a block boundary sits, not where a line of text sits — and shares only
the *horizontal* axis with the handles, per the next rule.)

**Content-left sharing (the horizontal analog, chip 4a).** The drag DROP
INDICATOR — the between-blocks insert bar and the expex new-item / into-item /
single-body bars — takes its x (and a horizontal bar's width) from the SAME
`resolveBlockFrame(el).contentLeft` / `contentWidth` the grab handles read,
never from an independent `getBoundingClientRect().left`. So the drop bar hugs
the block's text-left and lines up with the grab handles and the block content
by construction — it cannot drift from them. The distinction bites for an
INDENTED block whose box-left and text-left differ — an `exampleItem`, whose
box opens at the `a.` / `(n)` label column but whose prose is inset: the
canonical frame puts the bar in the PROSE column (where the dropped text lands),
not under the label. (The expex bars resolve the frame of the insertion site's
first content CHILD, robust to a body whose `data-uuid` isn't yet hydrated
mid-drag; a plain paragraph's box-left already equals its content-left, so
ordinary paragraph text is byte-unchanged.)

**Content-right sharing (the figure chrome, chip 4b).** The FIGURE CHROME — the
pick / scale / refresh row that tucks BESIDE a hugged figure/graphics block —
anchors its "beside" left to `resolveBlockFrame(el).contentRight`
(`contentLeft + contentWidth`, the rendered figure box's right edge), so it hugs
the image the way the grab handle hugs the marker on the LEFT: one frame on both
sides, no parallel `getBoundingClientRect().right` to drift. The beside↔overlay
responsive toggle (a per-figure RAF-coalesced `ResizeObserver`) is unchanged —
only the geometry SOURCE of the figure's right edge moved onto the frame. One
call-site subtlety: a figure's `[data-uuid]` node DOM is the full-COLUMN-width
`.react-renderer` host (the box the drop indicator correctly spans for a
full-width insert bar), so the chrome resolves the frame on the INNER
`.figure-block` hug box — whose right edge IS the image — not on the host. Leave
`resolveFirstLineTarget` untouched: descending it to the hug box would shrink the
drop indicator's figure-adjacent bar to image width (a chip-4a regression).

**Grab hit/hover halo.** The six dots stay a thin 12px box (the placement
math above pins it precisely on both axes — do NOT resize the box, the X
formula depends on its width). The *target*, though, is a wider transparent
`.text-object-grab-handle::before` halo CENTERED on the dots —
`--margin-handle-hit-pad` wide (≈ 1.8em, scaling with the editor font) × one
line tall — so the user can grab it even with the cursor occluding the dots.
Three rules:

- **It enlarges the target, never the dots.** The halo is a `::before` (part
  of the element for hit-testing), so the existing mousedown→lift gesture
  fires from anywhere in the halo with NO JS wiring. `z-index:-1` paints it
  behind the dots; the host's integer `z-index` forms a stacking context that
  contains the negative layer, so it can't fall behind the paper.
- **Hover/press feedback covers the whole halo.** The `:hover` / `:active` /
  `.is-pressed` / `.is-menu-open` background renders on the `::before` (the
  full ≈1.8em halo, centered on the dots), not the 12px box — so the enlarged
  target is visible the moment it's engaged. Keep the dots themselves visually
  unchanged.
- **Closely-spaced siblings clamp, don't overlap.** A nested block shows two
  handles on one row a short distance apart (measured on the dev doc: bullet
  container↔item ≈ 19px; example container↔item ≈ 37px). A full ≈1.8em (~27px)
  halo would overlap the 19px-apart pair, so each halo's half-width is clamped
  to half the distance to its nearest same-row handle. The component derives
  that distance from the already-resolved on-screen placements (NOT a doc walk;
  [TextObjectGrabHandle.tsx](src/text-objects/TextObjectGrabHandle.tsx)
  `applyHitCaps`, gated on the per-hover handle set so it stays O(1) per
  keystroke) and writes it to the handle as an inline `--margin-handle-hit-cap`
  (half the gap, px); the `::before` width is then
  `max(12px, min(var(--margin-handle-hit-pad), calc(var(--margin-handle-hit-cap) * 2)))`.
  Result: the 19px bullet handles shrink to 19px halos that meet at the
  midpoint with no overlap (each dots-cluster fully owned, the midpoint
  resolving to the inner/item handle — the more specific grab), while the 37px
  example handles keep full halos with a gap between them. Isolated handles and
  far-enough siblings are never clamped (the `min` picks the full pad).
- **The same cap carries the lane's OUTBOARD bound (task 526).** The halo is
  centred on the dots, so it reaches further left than the box does — by ~14px
  at the shipped default and ~20px at the font-size slider's max. Two things
  live out there and neither may be covered: the **fold chevron** (a click on
  it must fold, not open the block menu) and the **edge of the hover zone**
  (hovering outside it CLEARS the hover, so the handle vanishes as the user
  reaches for it). `applyHitCaps` therefore folds `HandleLane.minLeft` into the
  same `--margin-handle-hit-cap` the sibling clamp writes — one number, one CSS
  expression — which makes "the zone contains every rendered handle" a PROPERTY
  rather than two numbers agreeing.

Grab-handle drag is the **only** popout mechanism for text objects —
the per-kind popout buttons (`.par-popout-btn`, `.expex-popout-btn`,
etc.) were retired in the Text-Object refactor. Don't reintroduce a
parallel popout affordance.

## Source pods (raw bytes in a frame)

A block whose MODEL IS ITS BYTES wears the **source pod**: a framed
CodeMirror surface with a `+T` title strip above it, a fold chevron in the
margin's chevron column, a collapsed two-line preview, and a row-wide hover
sensor that reveals the grab handle anywhere in the pod's Y band.

Two wearers today — `texBlock` (raw LaTeX between `%!vtex:` sentinels) and
`forestBlock` (a whole `\begin{forest}…\end{forest}` env). Three rules:

- **One implementation, per surface.** In-place it is
  [SourcePodNodeView](src/components/SourcePodNodeView.tsx); popped out it is
  [source-pod-body](src/text-objects/floats/source-pod-body.tsx). A kind
  contributes a CONFIG (its `kind`, host class, source attr, chip label), never
  a copy of the chrome — the two surfaces must frame identically or the release
  from a lift visibly jumps. The float wears the in-place pod's config OBJECT
  (`TEX_POD_CONFIG` / `FOREST_POD_CONFIG`), not a restatement of it. The kind's
  NAME is not a config field at all: hints, badge and the delete confirm read
  the text-object registry row (`kindNoun(kind)`, `confirmDestructive`) — so the
  pod's own trash button and the grab handle show ONE dialog for one delete
  (task 1694).
- **The pod classes are `.source-pod*` and name nothing.** Only the HOST class
  names a node (`.tex-block`, `.forest-block`), and the wrapper-level rules take
  `:is(.tex-block, .forest-block)`. A second wearer that borrowed the first
  one's class would read as the wrong node forever after.
- **The corner chip names the bytes** (`.tex`, `forest`) — it is what tells the
  reader which language the pod is holding, so give every wearer one. It is
  `.source-pod-chip` inside `.source-pod-corner`, shared by both surfaces; a
  wearer that can RENDER its bytes gets the `.source-pod-mode-toggle` beside it
  (hover-revealed, `</>` to the source and a tree glyph back). The toggle is a
  separate control rather than a press on the chip: the chip's job is to be
  read, and a pod with no derived view has no second answer to give.

### Reaching a pod — the insertion surfaces

A pod-wearing block is INSERTED the way every other block atom is: a slash
command and one cell in the lightning grid's block-insert region, both routed
through the SAME `VIRGIL_ACTION_REGISTRY` row so the starter bytes, the uuid
mint, the container guard and the collab gate cannot diverge between them
(`\tex` → `tex`, `\forest` → `forest`). Three rules:

- **The grid cell dispatches through `runGridAction(id)`**, never a private
  ActionContext of its own — the `\tex` cell's own builder omits `canEdit` and
  is the known task-228 trap, not a pattern to copy.
- **The starter bytes live beside whatever VALIDATES them**, not beside the
  node: `freshForestSource` sits on the forest grammar leaf so its parse is a
  contract (a starter outside the render whitelist would open badge-first — a
  user's first tree telling them Virgil can't draw it).
- **The grid's last row may be PARTIAL.** Four columns and a growing block-insert
  family guarantee it; `MenuGrid`'s nav clamps a vertical move to the target
  row's real extent (nav-core R3), so a partial row stays reachable — at the cost
  of a remembered column that row cannot offer.

### A pod that can RENDER its bytes

A wearer may contribute a `derive(source)` — a rendered PREVIEW shown in place of
the code surface, and a BANNER of chrome shown above the body in both modes.
`forestBlock` supplies both from ONE parse (`deriveForestPod`); `texBlock`
supplies neither and its pod is byte-for-byte the pod it was. Three rules:

- **The preview is the default body; the source is one click away.** Clicking the
  preview is the natural path (it is where an edit happens); the corner toggle is
  the discoverable one. A `null` preview is an ANSWER — "these bytes have no
  derived view" — and it pins the pod to source mode, which is exactly the state
  a refusal wants.
- **A refusal is a WARNING, never an alarm.** `.forest-refusal-badge` is the
  amber tier (`--amber-100` ground, `--amber-500` edge and icon), one line, above
  the body, visible without hover, naming the construct that was refused and its
  line. RED is reserved for an action that would destroy content without a net,
  and nothing here can destroy anything: the bytes are the model, the render is a
  pure derivation, and the source sits right under the badge.
- **The picture prints; the chrome does not.** In `@media print` the derived body
  loses its frame and the corner, and the badge is dropped entirely — it is a
  statement about Virgil's renderer, not about the paper. What prints in its
  place is the source it was pointing at. Pinned in both directions by
  `src/lib/forest/__tests__/forest-chrome-contract.test.ts`.

## What reaches paper — editor state never does

> **What prints is the DOCUMENT, not the editor's current state.**

Three halves of one law. The **HIDE** half (task 408) is below; the **PAINT** half
(task 523) follows it; the **CHROME** half (task 535) follows that. The same
constraint about mechanism governs all three.

### The HIDE half — a fold

A folded section, a LOCKED focus band and a collapsed source pod are three
statements about the EDITOR. None was ever chosen as a print posture, and each
leaked a different unstated answer onto paper: a folded section printed nothing,
a locked band printed only the band with the rest of the document silently
absent, and a collapsed pod printed its two-line preview stub (task 408). All
three states are persisted per doc, so all three are ordinary starting
conditions, not transients. Four rules:

- **A screen-only fold suppresses nothing on paper.** `.section-folded` and
  `.focus-hidden` hide inside a single `@media screen` block in `globals.css`; a
  third hiding decoration joins THAT block rather than declaring its own
  `display: none`, and the membership is CI-enforced from the plugins' own
  stamped class literals.
- **The mechanism is a media query, never an attribute.** `html[data-printing]`
  and the `data-print-e-*` toggles are STAMPS, made by `enterPrintPosture`
  (`src/lib/print.ts`). Both print doors — Cmd+P and the browser's own
  File → Print — call it synchronously with the user's saved options (task 608),
  so a user's print CHOICE belongs behind an attribute. A posture the LAW
  mandates does not: the File → Print door went months stamping nothing, and a
  posture keyed on a stamp fails silently the day a door forgets. This is a
  constraint on every future print change, not a note about one fix.
- **The print block may not restate `display` for a folded block.** There is no
  value it could restate: `revert` discards the whole author origin for the
  property, so an `.expex-block` (grid) or a `.latex-comment` (flex) that
  happened to sit inside a folded section would print as a plain block with its
  layout destroyed, silently. Absence is the only exact answer.
- **A collapsed pod prints its SOURCE**, as an always-rendered `.print-only`
  body beside the screen preview — so the pod has no React dependency on print
  state at all. Source rather than the derived picture because a tree mounted
  while hidden lays out from canvas estimates whose ResizeObserver recovery
  cannot land inside a synchronous print snapshot. Editor-only pod affordances
  (the fold chevron, which paints red while folded, and the row hover sensor)
  stay off the paper for the same reason the corner and the badge do — and since
  task 535 all four, and the screen preview, are stamped `chromeOnly()` by the
  NodeView rather than hidden by name in the print block (the CHROME half,
  below). Pinned by `src/lib/__tests__/print-fold-posture.test.ts` and
  `src/components/__tests__/source-pod-print-body.test.tsx`.

### The PAINT half — a squiggle, a selection, an attention band

The other half of the same law, and the one 408 could not see. A decoration that
PAINTS view state is invisible to a census discovering `display: none` classes
from two hand-named files, so ten days after 408 the spellchecker (task 518)
shipped and printed — a red wavy underline under every word a stock en-US
dictionary does not know, through BOTH print doors, with `checkSpelling`
defaulting on. It is the one member of the class that needs no "Background
graphics" setting, because `text-decoration` is painted with the text. Four
rules:

- **A view-only decoration DECLARES itself**, by stamping the marker class
  beside its own: `class: viewOnly(SPELL_ERROR_CLASS)`, from
  `src/lib/view-only-chrome.ts`. ONE rule in `@media print` then zeroes
  `text-decoration`, `background`, `box-shadow` and `outline` on
  `.virgil-view-only` — path-independent, and it covers the spelling squiggle,
  the transient search/diagnostics/revision band and the bib cross-highlight
  ring with nothing to enumerate. The marker has NO screen rule, so adopting it
  restyles nothing.
- **Attention chrome is neutralised by ATTRIBUTE, on the colour var — and
  the attributes are a DECLARED vocabulary.** They land on the
  anchored paragraph, footnote marker or `.linked-anchor` ITSELF, so a blanket
  `background: none` there would also erase the user's persistent highlight tint
  — a user choice with its own print toggle, i.e. document content by this same
  posture. Instead the print block zeroes `--link-anchor-color`, which retires
  the footnote ring, both sides of the Mode-A accent rail and the Mode-B
  hover/selection wash + selection ring in one declaration (the idiom
  `.linked-anchor[data-anchor-archived]` already uses). A retired third channel,
  `data-link-highlight`, is what proved this has to be a DECLARED vocabulary: it
  was neutralised only by the coincidence that the reconciler stamped
  `data-card-selected` on the same element. Task 1148 deleted it — ONE painter
  per Mode-B span (the anchor reconciler) — and the vocabulary stays declared so
  a future channel joins by naming itself. The exception is stated too: the CITATION variant paints from the
  amber vars and is flattened by the older `.citation-node` print rule instead.
  Scoped to `.tiptap` so a card in the print appendix keeps its inline kind
  accent — except `outline`, whose rule is deliberately unscoped, because a
  selected card's outline is exactly what the appendix would otherwise print.
- **A decoration that renders DOCUMENT CONTENT never takes the marker.** A
  `pgmark-chip` draws a real `\pgmark{N}`; `latex-cmd` draws raw LaTeX the schema
  does not model. Those print. **Stated rather than implied:** `latex-cmd` still
  prints its editor GREY, where `.citation-node` is flattened to plain prose —
  whether the grey is chrome that should flatten too is a real question and a
  visible product change, deliberately not answered under a fix about editor
  STATE. Nor do the two HIDE classes take the marker: they are
  governed by ABSENCE from the print block, and the marker's neutralisation
  would reach the document blocks inside a folded section.
- **The census asks the QUESTION, not the mechanism.** Every production
  ProseMirror decoration in either silo must be view-only, a hide class, or on a
  small reviewed allowlist that states why it is document content — a hit is
  COVER-it. Pinned by `src/lib/__tests__/print-view-only-posture.test.ts`, whose
  stated limit is that imperative `classList.add` painters are not a bounded
  population (the one such site, the bib cross-highlight, is pinned by source).

### The CHROME half — a button, a lozenge, a "Figure not found"

The third generation of the same hole, and the one 523 could not see. 523's
census population is *every production file that constructs a PM decoration*
(`Decoration.<ctor>(`). **A NodeView constructs no decoration — it renders
JSX, or builds DOM by hand.** So the chrome a NodeView paints BESIDE the node it
renders was censused by nothing, and the figure NodeView paints more of it than
anything else in the app: the blue label lozenge, an empty figure's bordered
"Choose image…" button and "or click anywhere to edit code", the empty state's
`×`, "Figure not found: …" in danger red and "Loading …" — all reaching paper
through both print doors (task 535). Meanwhile the lozenge's exact twin
`.heading-annotation` sat on a two-item HAND LIST in the print block whose own
comment said a hand list was the thing the marker rule existed to replace.
Five rules:

- **A whole element that is not document content is `display: none`, not
  de-painted.** This is a DIFFERENT answer from the PAINT half, and measured:
  `.virgil-view-only` zeroes `text-decoration` / `background` / `box-shadow` /
  `outline`, every one of which leaves a "Choose image…" button's TEXT on the
  page. So the vocabulary has a third hook — `chromeOnly(<class>)` /
  `CHROME_ONLY_CLASS` in `src/lib/view-only-chrome.ts` — and ONE rule in
  `@media print` (`.virgil-chrome-only { display: none !important }`) hides
  every present and future member. The marker has NO screen rule.
- **The writer declares it, beside its own class.** `chromeOnly("figure-annotation")`,
  `chromeOnly("figure-empty-stack")`, the resolution states, the heading and
  title-field annotations, both fold chevrons, the source pod's corner /
  preview / badge / row sensor, a comment's grab bar, "( empty math )", the
  par-title `+T` / `×` / input. The two-item hand list and the four by-name
  pod rules are GONE from the print block; a class hidden BY NAME there is a
  second spelling of the same posture, and the one that drifts — pinned.
- **A NodeView's ROOT never takes the marker** — it IS the node. An EMPTY
  figure's root keeps its `figure` env on paper and has its drop-zone paint
  (dashed border, background, 80px floor) FLATTENED there instead, the
  `.citation-node` shape. Nor does a paragraph title: it is the user's own
  writing and prints; only its chrome CHILDREN are stamped.
- **A broken image path does NOT print.** Decided at the site: a print is a
  rendering of the paper, the path is in the `.tex`, and danger-red editor
  text in the body of a manuscript reads as damage, not information. The image
  simply is not there, which is the truth.
- **The census asks the QUESTION over a population that includes NodeView
  chrome.** `src/lib/__tests__/print-chrome-only-posture.test.ts` discovers
  every NodeView surface in either silo (the vanilla `addNodeView` bodies and
  the React components a `ReactNodeViewRenderer` mounts, plus what those
  components render) and, within each, every CHROME-SHAPED element — an
  affordance (a `<button>`/`<input>`, a click handler, `role="button"`, a
  `data-hint`) or a run of static UI copy the source spells as a literal.
  Each is stamped (itself or a chrome container above it) or carries a class
  on an EMPTY-by-default allowlist that states why it is DOCUMENT content
  (`figure-caption-label`, the par-title text, the derived forest picture).
  A hit is COVER-it. Its stated limits: vanilla ancestry follows
  `appendChild`-family statements only (an element landed via `replaceWith`
  or a helper carries its own stamp), and static copy is recognised by
  LETTERS, so a glyph-only, handler-less, hint-less span is invisible to it.

## Block images (figures & pictures)

`graphicsBlock` (a bare `\includegraphics`) and `figureBlock` (a captioned
`figure` env) share one NodeView and one `.figure-block` CSS family
(`isFigure` branches them). Four rules:

- **Hug the content.** A populated single image takes exactly the room it
  needs — the picture, plus the caption/lozenge for a figure — not a
  column-wide frame of empty space. `.figure-block-hug` shrinks the block
  to `width: fit-content`; the scale rides on the block as an inline
  `max-width: <widthPercent>%` of the text column while the panel fills it,
  so the image keeps its exact rendered size and the box collapses onto it.
  Subfigures (multi-source) and the empty-state CTA keep the full-width
  layout.
- **Pictures left, figures centered.** Justification splits by KIND on the
  hug class. A bare picture (`.figure-block-bare`) left-justifies at the
  text-column edge (`margin-inline: 0`, `text-align: left`) so an
  image-sized block shares a paragraph's left geometry — its left edge is
  the paragraph text-left, and the block affordances (grab handle, drop
  bar, expex-drop bar) line up with prose for free. A captioned figure
  (`.figure-block-wrapped`) stays centered (`margin-inline: auto`): a figure
  announces itself with a caption, so it reads as a centered block. ("If I
  want a picture centered, I put it in a figure.")
- **Chrome beside the image, overlay as fallback.** The hover chrome
  normally overlays the image's top-right corner. When the row fits in the
  space to the RIGHT of the (fit-content) block within the text column,
  FigureBlockNodeView measures it (`figure-chrome-beside.ts`) — a
  per-figure `ResizeObserver`, RAF-coalesced, recomputed on mount /
  image-load / scale / column-resize, PARKED for the length of a pane drag
  or window resize (the chrome is hover-hidden then; task 837), no doc
  walk — and adds `.figure-chrome-beside`, so the controls sit just
  outside the image instead of on top of it. A wide image with no room to
  its right keeps the overlay. (A left picture has the whole column − image
  to its right; a centered figure has the right half-gap.) Not CSS
  container queries — they force `contain: layout` on the React-NodeView
  wrapper and break inter-block rhythm.
- **The width box says what the document says.** A figure whose
  `\includegraphics` carries no `width=` renders at its NATURAL size, and the
  box shows an EMPTY field with an `auto` placeholder — never a fabricated
  number (pre-537 it printed "50", and the zero-change bail then refused the
  one value it displayed). The `−`/`+` steppers seed from a stated
  `DEFAULT_SCALE_PERCENT` (50 → 40 / 60) on their first press; the box itself
  never shows the seed. Whatever the box displays is committable, and a
  source that HAS a width keeps the task-470 rule: re-committing it
  unchanged persists nothing.
- **Delete never sits ON the image.** The hover chrome over the image
  carries only non-destructive controls — pick / scale / refresh — for the
  same reason the per-kind popout buttons were retired (above). A populated
  figure's delete is the `×` on its LABEL LOZENGE, which sits off the image
  (task 1265, `FigureAnnotation.tsx`); the empty-state placeholder keeps its
  own X in its chrome row — a half-made block's quick bail before it has a
  lozenge. Both are ONE door, `requestFigureDelete`
  (`src/lib/figures/delete-figure.ts`).
- **Figure chrome wears the shared vocabulary** (task 1593). The empty
  state's "Choose image…" is a `<Button variant="secondary">`; the tex-mode
  popover's field (and the math popover's) is `<Textarea density="dense">`,
  so it focuses to `--edge-strong`, never `--accent`. The translucent fill of
  chrome over an image is ONE token, `--chrome-glass`; the placeholder and
  error states wear the image's own `--pod-radius`, so the corner does not
  jump when the image loads; disabled chrome dims to the spec's 0.4.

### Block labels — off the paper

A label names a block for the editor; it is not part of the paper, so it never
sits in the text column. `useMarginLabelMode` stamps `data-margin-labels` on the
prose pod from the MEASURED margin (`marginLabelsFit`), and the mode decides
where every label goes:

| Mode | When | Where |
|---|---|---|
| `side` | the margin holds the column | a right-aligned column at `--margin-col-label`, quiet `--heading-annotation-color` text with no box |
| `hover` | code split, a narrow margin, or left-side markers in use | a raised pill above the block, on hover or keyboard focus |

Both are out of flow, so a label cannot move the text and the mode can flip
without a reflow. Floats and card editors sit outside the pod, carry no
attribute, and keep the label in flow. An example's pod stays hidden until it
has a label or the example is hovered, because the number already says what it
is. A wrapped figure keeps its label in flow: its float position leaves no
stable column. Everything here is chrome-only, so none of it prints.

## Marginalia

Two margins (left wider for the heading-fold chevron, right narrower).
Two-column grid per side (`MARGINALIA_COLS = 2`). Markers anchor to
paragraph UUIDs.

Seven types in `MARKER_META`: `quote`, `note`, `archive`, `revision`,
`cut`, `todo`, `error`. Each derives its color quartet from the
matching panel theme accent via `markerPaletteFromAccent()`.

**A note anchor is a soft tile.** The kind's glyph (14px) on a pale 14% tint of
its colour, no outline, deepening to 25% on hover. It has to stay recognisable
and draggable without competing with the text, so identity comes from the glyph
and the grab from the area: the 22px tile keeps the grid cell, and `::after`
widens the grab to 24px. Markers wrap after two columns, because the grid is
pod-anchored and its reserved margin is sized for two.

Click → opens panel + selects card + scrolls. Cmd-click → opens
without scrolling. Hover → highlights linked text range.

**The gutter feels stable: a card moves only when it must, and then it
slides (task 328).** "Scrolls" above is conditional, on both ends. Clicking
linked text re-places its card, and clicking a card scrolls the document to
its text, only when the counterpart is not ALREADY fully visible and near
enough — one predicate, `mayReposition` in `src/lib/reposition-policy.ts`,
answers that for every such gesture, and refusing writes nothing at all
rather than a no-op pin (the omni pin store holds one pin per deck, so even
a same-position pin would release another card's). When a move IS sanctioned
the omni wrapper glides instead of teleporting: `.omni-entry-slide`, 180ms
`transform` ease-out, opted in under `prefers-reduced-motion:
no-preference`, and withheld during the pod's first moments (the settle-loop
and font-swap corrections are not moves — animating them is a fly-in) and
during any live layout gesture, which the pane-drag law keeps imperative.
Motion is the reward for necessity: if you find yourself adding a
transition to something that moves often, the movement is the bug.

**Cramped margins hide the side (task 214).** The columns are pod-anchored at
fixed lane offsets while the prose edge moves with the margin, so a margin too
narrow to host the lane would paint badges over the text. Every margin-lane
element asks the same predicate — `laneSlotClearsProse(inset, available)` in
`src/lib/marginalia.ts`, given the MEASURED pod-edge → text-edge distance — and
degrades in its own way: the selection bolt TUCKS against the scrollbar (task
045), the marker grid HIDES that side outright (cells and "+K" pill together
— a two-column grid has no sub-lane to tuck into). Thresholds are
derived from where each element actually paints: bolt ≥ 104px, right grid
≥ 70px, left grid ≥ 52px. Reachable in the compressed code-split (48px comfort
gutter), zen, and any hand-dragged margin below the floor.

**"N unanchored" (task 410, task 544) — the margin lane holds MARKERS only.**
A card whose anchor can no longer be resolved to any live paragraph (its
stored UUID, its `linkedAnchor` mark, and its text snapshot are all dead —
the resolver SSOT `resolveCardAnchor` returns `source:'orphan'`) has no line
to align against, so it has no place in a lane whose x-axis means "beside the
text this points at". Its home is the **gutter's "N unanchored" bin** (the
omni column's sticky bin slot — see "Where the bins sit" and "The bins are
the ONE surface" above), reachable at every scroll position. The
**`UnanchoredCardsChip`** in the pod's sticky chrome header
(`UnanchoredCardsChip.tsx`: a `BadgeOrphaned` dot + "N unanchored",
click-to-expand into a small popover of that card's normal marker buttons)
is the bin's FALLBACK: it lists only the cards whose side has no bin
surface — zen, a collapsed column, the code split, the folded Reader
gutters — and renders nothing where the gutter can show them, so one fact
is never drawn twice (Gabriel: "should be just the gutter bar"). Each chip
entry behaves like any margin marker — click opens the card's panel; grab
(when editable) starts a drop-mode re-anchor session (the re-pin).

It used to be an `OrphanDock` pinned inside the margin column itself, and the
three reasons it moved are the reasons **nothing else may be added to that
column**: it overlapped the first blocks' marker cells and, being an opaque
`pointer-events-auto` surface above them, stole their clicks; it was culled by
the cramped-lane rule along with the cells, so the one surface that exists to
stop a card vanishing could itself vanish; and pinned at `top: 6` of a
non-scrolling pod it was unreachable on any scrolled document. The chrome
header is STICKY, so the chip survives every scroll position, both margin
regimes, and a side too narrow to host the lane — which is exactly what
qualifies it as the fallback for a side with no gutter.

It is deliberately NOT gated on the "show marginalia" toggle or the per-type
hide set — those are preferences about the lane, and a lost anchor is a
data-integrity fact, which this guide's own rule says is not hideable by a
layout preference. Archived cards ARE excluded (their home is the Archive
panel). The chip only appears when a card genuinely orphans against a
**non-empty** live-UUID set — never during the editor-mount gap (the marker
builder treats a zero-UUID resolve index as not-ready and falls back to the
raw stored pids, so a momentarily-empty doc can't false-flag every card).
This is render-layer only: the card and its sidecar are untouched, so a
reload (or a successful re-anchor) restores it to the grid.

## Top bar

32px (`--bar-base-h`; under WCO it grows to the OS title-bar strip), `--topbar-bg`, a paler step of the sand canvas, closed by a fine `--topbar-border` line (the `topbarBorder` pref, a visible step darker than the bar by default; zen drops it). It is the one band that belongs to the whole app; a pane's own toolbar, the PDF viewer's included, stands on the ground below it. One row, four occupants: the paper tabs (`TabStrip`), the must-see status segment, the collapsible tools (view switch, Compile, AI requests), and ⋯ (`BarMoreMenu`), which holds everything else and the folded tools. Hovers use `hover-on-dark`. The active tab is a
lozenge: `SEGMENT_ON`, the same white tile as the view switch, so the bar
has one way of saying what is selected. Inactive tabs are plain text in
the same 24px box. There are no dividers between tabs.

Icons in the Virgil bar are **16px tall**. Buttons are 24px
(`.topbarbtn`) so the icon sits with 4px of vertical padding. Don't
author 14px or 20px topbar icons.

### Bar status: must-see only

Gabriel (2026-10-15, task 1131): *"unless I absolutely have to see it, no."*
Tier 1 below is never auto-hidden, so what ENTERS it is decided by ONE table,
[bar-status-policy.ts](lib/bar-status-policy.ts): each status item reports its
state and `barStatusVisible(id, state)` says whether it is **must-see** — it
needs an action, something is at risk, or the user turned it on. Informational
states (a clean "Saved · 13:28", "Saving…", "Skills updated to v…") render
nothing on the bar; where the information is still useful it moves to a menu
(the skills version + restart hint ride the ⋯ menu's "Refresh skills" row).
The update chip is the one standing exception Gabriel asked for, and it says
exactly **"⟳ Virgil update"** — state detail goes in the hover hint, never in
the label. Every item renders through `BarStatusPill` (an actionable chip uses
its `onActivate` variant). A new bar status item adds a row to the table first;
the census (`bar-status-policy.test.tsx`) fails on an item the table does not
name. **Must-see means it LASTS** (task 1174, "if it's that short, I don't want
to see it"): every row also declares a `settleMs` the state must outlast before
it paints (plus an optional `immediate` for work genuinely at risk), and items
render through the ONE hook `useBarStatusVisible(id, state)`, which owns the
single settle timer — a state that clears itself inside its window never
paints, and no item carries a timer of its own. **The dwell belongs to a
document** (task 1389): a row's `scope: "doc"` (the `BarStatusDocScopedId`
union) makes the hook's third argument, the paper's id, REQUIRED — the items
are mounted unkeyed, so a paper switch must start a fresh window rather than
inherit the last paper's settled one.

**Bar occupants are spaced by their CONTAINER, never by themselves** (task
1354, *"there should be a small gap between visual elements"*). The status
items mount inside ONE status segment in `StatusCluster` whose `gap` and
trailing margin are the `--bar-occupant-gap` token (globals.css, beside
`--bar-seam-lift`): pills are spaced from each other and from the first tool or
⋯ after them. No occupant — `BarStatusPill` included — carries its own
margin; a bordered pill shows its edge, so per-item spacing that happens to
look right on a transparent `.topbarbtn` reads as "flush" on a pill. The gap is
not a root `gap` on the cluster (it would double around the zero-width
collapsed tool group), and an all-quiet segment is `:empty` and hides, margin
and all. The `.topbarbtn` tool row keeps its padding-as-spacing.

### Occupancy priority — who yields when the bar is narrow

The bar has more occupants than a narrow window has room for, so it has ONE
priority ladder rather than three independent positioners. Stated once, in
[bar-occupancy.ts](components/editor-layout/bar-occupancy.ts), and resolved from
measurements by `useBarOccupancy`:

1. **PROTECTED STATUS** — every row of `BAR_STATUS_ORDER`
   ([bar-status-policy.ts](lib/bar-status-policy.ts) is the list; it is not
   restated here, so it cannot drift), and the ⋯ menu itself. Never
   yields. That is not a
   layout preference: a data-integrity notice must not be hideable (see the save
   badge's tier rule), and ⋯ is what keeps a folded tool reachable and a
   collapse reversible. Its own width never depends on the verdict.
2. **TABS** — Gabriel's decision (2026-08-19): *"text tabs should occlude the
   tools in this case."* Tabs outrank the collapsible tools.
3. **COLLAPSIBLE TOOLS** — the `topbarRightCollapsed` group: the view switch,
   Compile and AI requests. Auto-collapses into ⋯ when tiers 1+2 need the room,
   so the tools stay REACHABLE: their rows appear in the menu while they are out.
   Collapse beats bare z-order for exactly that reason: a tool hidden under a tab
   is unclickable with no affordance to reach it. An explicit user toggle
   outranks the rule in both directions — the rule governs the DEFAULT.

When the tabs STILL do not fit after the tools have yielded, tier 2 degrades
in a stated order rather than clipping — Gabriel's decision (2026-08-31,
task 561) on the fork 395 left open, and the ladder the Library's inner strip
had already shipped as "F#15", promoted into one shared module
([tab-strip-occupancy.ts](components/chrome/tab-strip-occupancy.ts)) that BOTH
strips read:

- **COMPRESS.** Inactive tabs share the width (`flex-shrink`, weighted by their
  natural width, so long names give first) and their LABELS ellipsize down to
  `INACTIVE_MIN_LABEL_PX`; a tab's own floor is its fixed chrome plus that, so a
  pinned tab with a menu never overflows its own box at the floor. The ACTIVE
  tab is `shrink-0` and RESISTS — it holds its name, and its only floor is a
  minimum size for a short name (`FOLDER_TAB_VARIANTS[v].activeMinContent`,
  per variant because the two content rows differ). The Library root tab is
  the strip's PINNED tab (Chrome's pinned tabs) and never compresses.
- **SCROLL.** Past the floors the strip scrolls — a native `overflow-x: auto`
  scroller with its scrollbar hidden (Chrome/Safari's bare treatment; no
  arrows), a vertical wheel over it mapped onto horizontal scroll (Firefox's
  and VS Code's tab-bar convention; a genuine horizontal swipe and Shift+wheel
  stay the browser's, and a wheel that cannot move the strip is not consumed),
  and the ACTIVE tab always nudged fully into view by the minimum `scrollLeft`
  delta — on activation, on open, on a neighbour's close, and when the strip
  itself narrows — never `scrollIntoView()`, which centres and races. The `+`
  is an ACTION, pinned outside the scroller. A paper/library drag toward a
  strip edge auto-scrolls it.

Under the ladder is still a structural FLOOR: the tab row lives in a scroll
container, which clips, so even at the bottom of the ladder a tab can never
paint over tier 1. `overflow-x: auto` coerces an unstated vertical axis to
`auto`, so the scroller states its axis `hidden`. **A new bar occupant declares which tier it is in; it does not
position itself against the others** — and nothing in a higher tier changes
width in response to the verdict, which is what keeps the rule from
oscillating against its own output (the save pill therefore honours the user's
collapse *preference*, never the auto verdict). The occupancy rule is fed the
tab row's NATURAL width, recovered from a compressed row by
`tabRowNaturalWidth` (each label's `scrollWidth` still reports its
un-ellipsized text width): fed the compressed box, collapsing the tools would
let the tabs decompress, the rule would expand the tools, and the bar would
oscillate.

The collapsible group collapses by WIDTH rather than unmounting, so that its
natural width stays measurable. Three things the unmount used to give it are
paid on the collapse edge instead: its children REMOUNT (so a child's own open
menu closes — `visibility: hidden` cannot reach a body-portaled dropdown),
focus moves to ⋯ (never left in an `aria-hidden` subtree), and the clip
applies only while collapsed (an unconditional one trims focus rings in the
expanded state).

Both tab renderers cap their label at `TAB_LABEL_MAX_PX`
([folder-tab-geometry.ts](components/chrome/folder-tab-geometry.ts)) — the
inline (inactive) label and the ACTIVE folder tab's label span. A tab that grows
without bound with its document's name is what put a label across the status
cluster in the first place.

**Dropdowns from a sticky bar must be body-portaled.** The Virgil bar is
`sticky top-0 z-30`, which establishes a stacking context — any dropdown
rendered `position:absolute` inline inside it is trapped at z-30 and
floating panels / popped cards (z-1200+) paint over it, no matter how
high the dropdown's own `z-index` (this was backlog #9). Render such
dropdowns with `createPortal(..., document.body)`, position them from the
trigger's `getBoundingClientRect()` via `useFloatingMenuPosition`
(`src/hooks/useFloatingMenuPosition.ts`), and give them the chrome-menu
tier **`zIndex: 2000`** (matching `DragHandleMenu` / `ActionsMenuPanel`).
The cleanest way to satisfy all three is to render the dropdown through the
shared `<Menu>`/`MenuProvider` primitive (`src/components/menu/`), which
already body-portals, positions via `useFloatingMenuPosition`, and rides
`OPEN_CHROME_MENU_Z` — see `ExternalChangeBadge` and `CollabStatusPill`'s
kebab menus, the two topbar status-cluster dropdowns, for the reference
wiring (`excludeRefs={[wrapEl]}` to exempt the outside trigger,
`trackAnchor` off the kebab ref). `TabPlusMenu` (the "+") and the Help
(`?`) menu also follow this rule; the `MyPapersPod` "Add paper" menu still
renders inline `absolute` but lives in the Library tab, away from the
editor's floating overlays — port it if that ever changes.

**Status dots — one primitive, a SEMANTIC tone, never a colour.** The tiny
round "something is up" indicator is `<StatusDot tone=… size=… >`
(`src/components/StatusDot.tsx`). A caller names what the dot MEANS
(`warn`, `ok`, `danger`, `info`, `muted`, `inactive`, `collab-active`,
`collab-idle`) and the primitive owns the only tone→token map; there is no
`color` prop, because a caller that can pass a colour can pass a hex. Sizes are
the two the app paints — `sm` (6px, an overlay badge or an inline marker beside
a label) and `md` (8px, a first-class state indicator inside a pill) — and
`size` is required, since the repo had no rule distinguishing them and a guessed
default is a decision nobody made. Passing `label` opts into `aria-label` + the
`data-hint` tooltip; omitting it renders `aria-hidden`, which is right whenever
adjacent text already states the fact.

The tone vocabulary is deliberately semantic, not chromatic. A colour-named
state union (`"red" | "green" | "yellow"`) only moves the paint decision up a
layer: the producer names the pixel and every consumer re-derives the meaning.
So a producer whose value ends up in a dot returns tones — see
`aiRequestDotStatus`'s `AiDotTone`, a subset of `StatusTone`.

Two tones exist because their families genuinely differ, and merging them would
be a colour change wearing a cleanup's clothes: `muted` is ink (a state that is
real but unreachable — a stale collaborator) and `inactive` is an edge weight (a
mechanism switched off — disk watching paused). The collaborator pen pair has
its OWN `--status-collab-*` tokens rather than the `--status-*` traffic light,
because the collab pill is a **mode** indicator, not an alarm, and ships a
softer palette — and specifically not `--note-color` / `--amber-500`, which
those hexes are byte-identical to today: borrowing them would let a retint of
the Note card kind repaint the collaborator dot. **When a raw literal happens to
match a token from another family, that coincidence is not a reason to adopt it.**
CI: `status-dot-ssot.test.ts` censuses both silos for hand-rolled dots.

**Compact bar widgets — the bar's first non-button resident.** The right
cluster is otherwise all 24px `.topbarbtn` icons; the pomodoro timer
([PomodoroTimer.tsx](components/PomodoroTimer.tsx), task 354) is the first thing
on it that is a small *readout with controls*, so its shape is the precedent for
the next one. It is the bar pill's **widget slot** (task 1214 — "The bar status
pill" above): `BarStatusPill` owns the chrome (the one `BAR_STATUS_PILL_CLASS`,
the `quiet` register, the width cap) and the announcement, and the widget
supplies only its controls. The chrome sits INSIDE the 24px row (`py-0.5`, 16px
controls), never taller, because the whole bar row shares one seam anchor and a
tall resident reintroduces the two-baseline drift task 289 removed. Its ghost
controls take `focus-ring` rather than the `iconbtn` geometry (20px is too big
for the pill) and spell that class at each button, since the a11y census reads
the literal `className`. Its progress track/fill is a 3px `--track-bg` /
`--accent` pair, flipping to `--positive` on completion, with **no motion** — a
pulse on the app's top bar outstays its welcome. Completion is SAID, not only
shown: the pill passes `announce="Writing timer done"` (task 1390), which the
bar's one announcer speaks once on the completion edge.

Two rules generalize past the timer. **A resident is PROP-LESS**: `TopBar` /
`TabStrip` / `StatusCluster` are memoized precisely so background ticks don't
repaint the bar, so a widget with its own clock or feed reads a module store
through `useSyncExternalStore` (`src/lib/pomodoro-timer.ts` is the reference) and
keeps its per-second state in its own leaf. A value threaded through
`StatusClusterProps` type-checks perfectly and repaints the whole bar on every
tick. **And a widget's placement is an affordance, not a slot**: the timer is
STARTED from a menu and stays VISIBLE on a stripped bar. Its Timer row lives in
the ⋯ menu (protected tier, not zen-gated — reachable from a collapsed strip and
in zen), its status dot rides the ⋯ trigger, and the WIDGET renders before the
`topbarRightCollapsed` group. A menu row closes its menu like every sibling —
the one prop a resident's menu row may take is the menu's `close`, never its own
state. State the placement at the site; don't let a new resident mint a gating
exception for itself.

**Window insets / WCO title bar.** The bar's geometry is inset-aware. One
variable family — `--window-inset-{top,right,bottom,left}` (globals.css,
"Window insets" block) — is the SSOT for every OS/browser-reserved edge: it
reads the live `env(titlebar-area-*)` (Window Controls Overlay, opted into via
`app/manifest.ts`) and `env(safe-area-inset-*)` (notch; needs `viewport-fit=cover`,
set in the `viewport` export in `app/layout.tsx`). All resolve to **0 in a
normal browser tab**, so consuming them is a no-op off-install. The `.virgil-bar`
rule uses them to (a) grow the bar — `min-height: max(--bar-base-h,
--window-inset-top)` — so it BECOMES the reserved title-bar strip when Chrome's
PWA toolbar folds up, and (b) inset its material (`padding-left/right`) so the
tabs/buttons clear the window controls. WCO chrome is gated on the SSOT
selector `:root[data-display-mode="window-controls-overlay"]` (NOT a raw
`@media (display-mode: …)`): the bar is `-webkit-app-region: drag` (a native
window-drag handle); its content clusters are marked `no-drag` **wholesale**
(`.virgil-bar > *`) — an opt-in model, not an interactive-leaf allowlist, so a
non-semantic clickable child (e.g. a folder-tab `<div onClick>`) can't silently
become a dead drag region — and empty filler opts back into dragging with
`[data-window-drag-zone]`. It also nudges the bar's bottom seam 1px below the
OS titlebar-strip edge (`min-height: max(--bar-base-h, calc(--window-inset-top
+ 1px))`) so the `border-b` isn't clipped in the traffic-light gutter. Reactive
state (display mode, px insets) lives in
[`useWindowChrome`](hooks/useWindowChrome.ts) — a window-level store (exempt from
keystroke sanctity, like `DiskWatcher`) that mirrors `data-display-mode` onto
`<html>`; a pre-paint bootstrap in `layout.tsx` seeds it flash-free. Imperative
JS clamps read `getWindowInsetTopPx()`. **Any new top-anchored chrome should
keep clear of `--window-inset-top` rather than assuming `y=0`** (dialogs and
floating panels already do). Because the gate is the `data-display-mode` SSOT,
WCO chrome now renders in the dev preview too — set
`localStorage['virgil:wco-debug']='1'` (or append `?wco-debug`), which forces
the attribute AND injects synthetic insets.

## Folder tabs — layout-driven chrome

The Library's inner panel tabs render their ACTIVE tab through
`src/components/chrome/FolderTabChrome.tsx` with the geometry SSOT
`src/components/chrome/folder-tab-geometry.ts`. A folder tab says "this
sheet belongs to this tab", so it stands only where it opens a sheet; the
Virgil bar's outer tabs are lozenges (see "Top bar"). The silhouette is a three-piece composition — two constant
SVG end caps (swoop foot + shoulder; half-pixel crispness baked in once)
plus a stretchable middle (fill background + 1px top border) — so the tab
tracks any width purely by layout. Rules that generalize:

- **No measured chrome.** Never rebuild geometry from a
  ResizeObserver/getBoundingClientRect; if only one dimension varies,
  decompose into constant caps + a stretchable middle.
- **Ink cushion by construction.** Stroke ink sits ≥ 1 CSS px from every
  clip boundary (`TAB_TOP_GUTTER` inside the caps; `STRIP_TOP_HEADROOM`
  padding on a clipping strip) — never flush against an
  `overflow: hidden` edge.
- **Seam fusion by z-order.** The active tab's open-bottom stroke +
  bottom fill row overlap the body/canvas 1px top border via
  `marginBottom: -FOLDER_TAB_SEAM_OVERLAP` — no measured bridge, correct
  mid-drag.
- **Integer widths without measurement.** Text metrics make `max-content`
  fractional, which would put an edge-positioned cap's baked half-pixel
  stroke off device-pixel phase (AA-soft right edge). Both wrappers use
  `width: calc-size(max-content, round(up, size, 1px))` (Chromium 129+;
  Virgil is Chromium-only) — the old forks' `Math.ceil(measured)` with
  layout still owning the size.
- **Inactive tabs are flat** (BackgroundTab / InlineTabLabel) — no
  silhouette, by design.
- **A page-edge row has ONE painter, and the layer that overlaps it is
  not it.** A strip that pulls itself over a body's 1px top border (the
  negative-margin seam above) does so only so its ACTIVE-TAB CHILD can
  cover that row under the tab's own footprint — which makes the strip a
  clip/positioning box, never a paint box. CSS backgrounds fill the
  **padding** box, so an opaque field on such a layer erases the border
  across its whole width: under every inactive tab, in the inter-tab
  gaps, along the tail, and through the swoop-foot valleys that
  `bridgeSpan: "body"` deliberately leaves open *because* the border is
  meant to show there. Paint the field ONCE, on the container that owns
  it, and let descendants paint over it; if a layer in the seam genuinely
  needs its own field, clip it above the row (`background-clip`, a
  gradient stopping 1px short) rather than covering it. Do **not** answer
  a missing baseline with a second painter (a strip-wide
  `inset 0 -1px 0` shadow): two painters on one device row coincide only
  at integer layout positions, which is the sub-pixel double-line class.
  Guarded in `library/components/panel-tabs/__tests__/` — both a
  block-scoped source census over seam-overlapping style blocks and a
  RENDERED assertion, because the older contract pinned the border
  *string* and stayed green for a year in which that border painted no
  pixels (task 2026-08-09-324).

## Library tab — double-tab pattern

Each open document renders a paired DocTab + LibraryTab in the Virgil
bar (the LibraryTab is the manila "shadow" tab in `--library-bg`). When
the user activates the Library pane, the tab body itself contains a
**second** layer of tabs — Central (the full catalog) plus any
spawned curated libraries — across left and right panels. Two layers of
tabs is intentional: outer = "what document am I in," inner = "which
slice of the library am I looking at."

All Library-specific UI lives under `library/` (sibling of `src/`).
Style tokens unique to the Library tab body — pill colors, paper-render
rules, `\pgmark{}` chip styling — live in `library/styles/library.css`,
imported once from `src/app/globals.css`. Avoid pulling those rules
into the global stylesheet; keeping them isolated is what lets the
Library subsystem be edited without churn elsewhere in Virgil.

## Suggestion vocabulary

Three keys for binary acceptance: **Y** accept, **N** reject, **S**
skip. Used wherever a user reviews items — extend to any new
accept/reject flow.

## What this guide does not cover

Empty-state **designs** — icon, typographic tiering, an example card —
first-run onboarding, AI-pass review modes, the 6-dot vs 3-line
drag-handle decision, the marginalia overflow design. These are real
design questions but they are **product decisions**, not
systematization. Track them separately — as tasks, not as a second doc.
(What *is* systematized about empty states — the one `PANEL.empty` class
and the copy contract on it — is under §Panels above; only the richer
composition stays out here.)
(The three the 2026 migration deferred — the active-tab swoop, the
6-dot/3-line handles, and marginalia overflow — are recorded in the
historical `docs/virgil-design-system/10-audit.md` §9/§11/§12.)
