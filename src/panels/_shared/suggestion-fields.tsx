"use client";

/**
 * Shared suggestion-card field vocabulary for the Cutter and Revisions
 * panels. Their suggestion cards (CutterSuggestionCard /
 * RevisionSuggestionCard) had byte-identical copies of the field maps,
 * `FieldBlock`, `AuthorChip`, and the status/author header trailing — the
 * only real difference being the per-panel body typography key. This module
 * is the single source of truth; both cards consume it (Cutter passes
 * `panelKey="cut"`, Revisions `panelKey="revision"`).
 *
 * `FieldTitleRow` / `CopyButton` live here too — module-private: the field
 * blocks below are their only callers.
 */

import { useRef, useState, type ReactNode } from "react";
import { Button, Chevron, PANEL, PodDisclosure } from "@/components/panel-primitives";
import { CommitActions } from "@/components/CommitActions";
import { usePanelBodyStyle } from "@/hooks/usePanelTypography";
import { useTabIndent } from "@/hooks/useTabIndent";
import { countWords } from "@/hooks/useWordCount";
import { canProducePendingChanges } from "@/lib/pending-changes-flag";
import type { PendingChangeFamily } from "@/links/apply-suggestion";
import { usePendingChangeController } from "@/links/pending-change-controller";
import { useOptionalCardAnchorPass } from "@/components/editor-layout/contexts/card-anchor";
import {
  SUGGESTION_BLOCK_TEXT,
  suggestionAnchorBlock,
  suggestionApplicability,
  suggestionInsertability,
  suggestionLacksReplacement,
  type SuggestionLike,
} from "@/links/pending-change-actions";
import { usePreviewDir } from "@/links/pending-preview-store";
import {
  CapturedPassage,
  capturedPassageOneLine,
} from "@/panels/_shared/captured-passage";
import type { PanelBodyKey } from "@/lib/panel-typography";

// The field vocabulary itself (the union, the grid order, the read-only set)
// is pure data and lives in its own leaf so non-UI code — notably the content
// model's derived guard — can read it without pulling the panel widgets in.
// Re-exported here so every existing call site keeps working.
export {
  FIELD_ORDER,
  FIRST_EDITABLE_FIELD,
  READONLY_HUMAN_FIELDS,
  hasSuggestionReplacement,
  suggestionReplacement,
  type SuggestionField,
} from "./suggestion-field-vocabulary";
import type { SuggestionField } from "./suggestion-field-vocabulary";
import { describedHint, iconHint } from "@/components/Hint";
import { SegmentedToggle } from "@/components/SegmentedToggle";
import { useCopyFlash } from "@/hooks/useCopyFlash";
import { cardPrimaryFieldProps } from "@/lib/card-primary-field";
import type { SuggestionStatus } from "@/cards/suggestion-status";
import { CheckIcon } from "@/components/icons/CheckIcon";
import { CopyIcon } from "@/components/icons/CopyIcon";

/** The two cards share one status union, owned by the dependency-free leaf
 *  (task 1499). `applied`/`stale` are flag-ON-only (pending-changes-flag). */
export type { SuggestionStatus };
export type SuggestionAuthor = "human" | "ai";

/** `accepted` is the one member with a semantic token behind it — it is the
 *  same "a thing you were working toward is DONE" statement the goal strip's
 *  reached fill makes, so both read `--positive` (task 286). `stale` reads the
 *  warm `--amber-500` token, the amber family StatusDot's `pending` tone uses
 *  (task 951 — no raw Tailwind amber survives in source). The other three
 *  are still raw palette literals, pinned on `PERMITTED_RAW_PALETTE_LITERALS`
 *  in panel-chrome-palette-guardrail.test.ts: this map is a five-way status
 *  vocabulary whose home is arguably the `--status-*` traffic-light family,
 *  and converging it would MOVE four colours — a visual call, not a swap. */
export const STATUS_DOT: Record<SuggestionStatus, string> = {
  pending: "bg-blue-400",
  applied: "bg-sky-300",
  stale: "bg-[var(--amber-500)]",
  accepted: "bg-[var(--positive)]",
  rejected: "bg-red-400",
};

export const STATUS_LABEL: Record<SuggestionStatus, string> = {
  pending: "Pending",
  applied: "Applied",
  stale: "Stale",
  accepted: "Accepted",
  rejected: "Rejected",
};

export const FIELD_LABEL: Record<SuggestionField, string> = {
  original_text: "Original",
  suggested_text: "Suggested",
  explanation: "Explanation",
  user_text: "Your text",
  instructions: "Instructions",
};

export const FIELD_PLACEHOLDER: Record<SuggestionField, string> = {
  original_text: "Target text…",
  suggested_text: "Replacement text…",
  explanation: "Why this change…",
  user_text: "Your revision…",
  instructions: "Instructions for the AI…",
};

/**
 * affirmative-green-exempt (and its red twin, already pinned): the
 * ORIGINAL / SUGGESTED field dialect is a DIFF legend, not an affirmative
 * control. `original_text`'s red half sits on
 * `destructive-red-tokens.test.ts` → PINNED_STOCK_RED_SITES with the reason
 * ("a DESIGNED look… repainting them needs two rungs this family does not
 * have — a light border and a dark body ink — and a visual decision per card
 * surface, which is a product call, not a sweep"), and the emerald half is
 * the same statement in the same dialect: a ground, a border, a body ink, a
 * placeholder ink and a focus border, none of which the four-rung
 * `--positive` family expresses. Converting one half and pinning the other
 * would leave one legend speaking two vocabularies. Repaint BOTH or neither.
 */
export const FIELD_TEXTAREA_CLASS: Record<SuggestionField, string> = {
  original_text:
    "w-full bg-danger-soft border border-red-200 rounded px-2 py-1.5 text-red-700 placeholder:text-red-300 focus:outline-none focus:border-red-400 resize-none min-h-[36px]",
  suggested_text:
    "w-full bg-emerald-50 border border-emerald-200 rounded px-2 py-1.5 text-emerald-800 placeholder:text-emerald-400 focus:outline-none focus:border-emerald-400 resize-none min-h-[36px]",
  explanation:
    "w-full bg-surface border border-[var(--border)] rounded px-2 py-1.5 placeholder:text-ink-muted focus:outline-none focus:border-edge-strong resize-none min-h-[36px]",
  user_text:
    "w-full bg-surface-muted border border-[var(--border)] rounded px-2 py-1.5 placeholder:text-ink-muted focus:outline-none focus:border-edge-strong resize-none min-h-[36px]",
  instructions:
    "w-full bg-surface-muted border border-[var(--border)] rounded px-2 py-1.5 placeholder:text-ink-muted focus:outline-none focus:border-edge-strong resize-none min-h-[36px]",
};

/** The READ-ONLY Original passage's chrome — `FIELD_TEXTAREA_CLASS.original_text`
 *  itself (so the read-only and editable renderings of one field cannot drift
 *  on chrome; the textarea-only members `placeholder:*` / `focus:*` /
 *  `resize-none` are inert on a div) plus `break-words`, which a textarea gets
 *  for free and a div does not. The ONE spelling every read-only Original
 *  reads: `FieldBlock`'s captured passage AND the comment cards' excerpt cue
 *  (`useExcerptCue`) — which used to hand-copy the string minus `w-full` /
 *  `min-h-[36px]`, so a short excerpt drew a shorter red box in a comment card
 *  than in a suggestion card and a comment⇄suggestion morph jumped height
 *  (task 2026-12-09-1753). */
export const READONLY_ORIGINAL_CLASS = `${FIELD_TEXTAREA_CLASS.original_text} break-words`;

/** The ONE collapsed-Original one-liner, shared by the comment cards' excerpt
 *  cue and the collapsed suggestion card (task 2026-12-09-1753 — they were
 *  styled two ways: quoted at `/80` vs `→`-prefixed at `/70`). A diff legend's
 *  removed half, so its red is pinned with the field dialect
 *  (`destructive-red-tokens.test.ts`), not repainted. */
export function CollapsedOriginalLine({ text }: { text: string }) {
  return (
    <span className="text-ink-subtle">
      → <span className="text-red-700/70 italic">{text}</span>
    </span>
  );
}

// Per the design rule: substantive fields show a word count + copy button next
// to the section title. Explanation is meta and skips both.
export const FIELDS_WITH_WORD_COUNT: Set<SuggestionField> = new Set([
  "original_text",
  "suggested_text",
  "user_text",
  "instructions",
]);

/** Fields whose className already provides a deliberate color cue (red for
 *  original, green for suggested). At those textareas we apply only the
 *  registry's font family + size, not its color, so the visual cue is
 *  preserved. */
export const FIELDS_WITH_COLOR_CUE: Set<SuggestionField> = new Set([
  "original_text",
  "suggested_text",
]);

export function AuthorChip({ author }: { author: SuggestionAuthor }) {
  const isAi = author === "ai";
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded text-2xs font-medium tracking-wide ${
        isAi
          ? "bg-[var(--accent)]/10 text-[var(--accent)]"
          : "bg-surface-muted-strong text-ink-body"
      }`}
      {...describedHint(isAi ? "AI-authored" : "Human-authored")}
    >
      {isAi ? "AI" : "Human"}
    </span>
  );
}

/** Status dot + author chip + status label — the suggestion-card header
 *  trailing, shown docked and (via the `toFloatable` factory) in `FloatChrome`.
 *  Shared by both the cutter and revision suggestion cards. */
export function SuggestionTrailing({
  status,
  author,
}: {
  status: SuggestionStatus;
  author: SuggestionAuthor;
}) {
  return (
    <>
      <span
        className={`inline-block w-2 h-2 rounded-full shrink-0 ${STATUS_DOT[status]}`}
        data-hint={STATUS_LABEL[status]}
        aria-hidden="true"
      />
      <AuthorChip author={author} />
      <span className="text-2xs text-ink-muted">{STATUS_LABEL[status]}</span>
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const { copied, copy } = useCopyFlash();
  const handle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!text) return;
    void copy(text);
  };
  return (
    <button
      data-iconbtn-exempt="inline text glyph sized by its text line, not a box"
      type="button"
      onClick={handle}
      onMouseDown={(e) => e.stopPropagation()}
      disabled={!text}
      {...iconHint({ label: "Copy", pos: "above" })}
      className="text-[var(--muted-light)] hover:text-ink-strong cursor-pointer disabled:opacity-40 disabled:cursor-default focus-ring"
    >
      {copied ? (
        <CheckIcon />
      ) : (
        <CopyIcon />
      )}
    </button>
  );
}

function FieldTitleRow({
  label,
  kindHint,
  text,
  showCopy,
  showWordCount,
  folded,
  onToggleFold,
}: {
  label: string;
  kindHint?: string | null;
  text: string;
  showCopy: boolean;
  showWordCount: boolean;
  folded?: boolean;
  onToggleFold?: () => void;
}) {
  const words = countWords(text);
  return (
    <div className="flex items-center justify-between gap-2 mb-1">
      <div className="flex items-center gap-1.5 min-w-0">
        {onToggleFold && (
          <button
            data-iconbtn-exempt="outline chevron: sub-spec glyph box by design (STYLE_GUIDE)"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFold();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="text-[var(--muted)] hover:text-ink-strong cursor-pointer flex items-center focus-ring"
            {...iconHint({ label, hint: "Toggle fold", pos: "above" })}
            aria-expanded={!folded}
          >
            <Chevron expanded={!folded} />
          </button>
        )}
        <span className="card-meta-label">
          {label}
        </span>
        {kindHint && (
          <span className="text-2xs text-ink-muted lowercase">
            {kindHint}
          </span>
        )}
      </div>
      {(showWordCount || showCopy) && (
        <div className="flex items-center gap-2 shrink-0">
          {showWordCount && (
            <span className="text-2xs text-ink-muted tabular-nums">
              {words} {words === 1 ? "word" : "words"}
            </span>
          )}
          {showCopy && <CopyButton text={text} />}
        </div>
      )}
    </div>
  );
}

/**
 * The captured-selection excerpt cue shared by the two comment cards
 * (`CutterCommentCard` / `RevisionRequestCard`). A comment anchored to a text
 * selection stores that span in `card.selectedText`; both cards surface it the
 * same way and must not drift (task 200 — the revision twin never grew this,
 * so it rendered no cue about which passage it targeted):
 *
 *  - `excerptBlock` — an "Original" section rendered ABOVE the body via
 *    `EditableCard`'s additive `aboveBody` slot, fold-toggleable, in the
 *    suggestion-card "Original" dialect (`FieldTitleRow` + red danger-soft
 *    block). Owns its own fold state.
 *  - `compressedExcerpt` — the red-italic quoted one-liner a collapsed card
 *    shows in place of the rich-text body summary.
 *
 * Both are `undefined` when there is no `selectedText`, so a card can fall
 * back to its body-derived summary. This is the single source of truth so the
 * two hand-forked comment cards can't diverge again.
 *
 * Since task 488 BOTH halves render through the `captured-passage` door: the
 * expanded excerpt as read-only borrowed main text (so italics, math and
 * citations read as they do in the paper — Gabriel's "should be more like an
 * archive card"), the collapsed cue through the door's one-line projection of
 * the SAME resolution, so the two can never disagree about what the passage
 * says. The copy button still copies the raw bytes.
 */
export function useExcerptCue({
  selectedText,
  selectedContent,
  kindHint,
  label = "Original",
}: {
  selectedText?: string | null;
  /** The rich capture taken at anchor time (task 488). Preferred over the
   *  flattened string when present; absent on every pre-488 card. */
  selectedContent?: unknown;
  kindHint?: string | null;
  label?: string;
}): { excerptBlock: ReactNode | undefined; compressedExcerpt: ReactNode | undefined } {
  const [folded, setFolded] = useState(false);
  // A captured passage is MAIN TEXT wherever it is shown, so it takes the
  // main-text (footnote/serif) typography on every surface — the same
  // treatment the archive card body gets.
  const bodyStyle = usePanelBodyStyle("footnote");
  if (!selectedText && !selectedContent) {
    return { excerptBlock: undefined, compressedExcerpt: undefined };
  }
  const src = { latex: selectedText ?? "", content: selectedContent };
  const excerptBlock = (
    <div className="mb-2">
      <FieldTitleRow
        label={label}
        kindHint={kindHint ?? null}
        text={selectedText ?? ""}
        showCopy={true}
        showWordCount={true}
        folded={folded}
        onToggleFold={() => setFolded((f) => !f)}
      />
      {!folded && (
        <CapturedPassage
          {...src}
          bodyStyle={bodyStyle}
          className={READONLY_ORIGINAL_CLASS}
        />
      )}
    </div>
  );
  const compressedExcerpt = <CollapsedOriginalLine text={capturedPassageOneLine(src)} />;
  return { excerptBlock, compressedExcerpt };
}

/** A single labelled suggestion field (title row + textarea). `panelKey`
 *  selects the per-panel body typography ("cut" or "revision"); everything
 *  else is shared.
 *
 *  READ-ONLY `original_text` (task 488) is not a textarea: it is a CAPTURED
 *  PASSAGE — a quote of the paper — so it renders through the shared door as
 *  borrowed main text, keeping the field vocabulary's red chrome. Every
 *  EDITABLE field stays a textarea over the raw bytes: the apply path splices
 *  `suggestionReplacement` (`user_text || suggested_text`) as BYTES, so the
 *  string must remain the authoritative currency wherever the user can type.
 *  The rich form is
 *  display-only and is never written back. */
export function FieldBlock({
  field,
  value,
  content,
  onChange,
  readOnly,
  kindHint,
  panelKey,
  primary,
}: {
  field: SuggestionField;
  value: string;
  /** The rich capture behind `original_text`, when the card has one (task
   *  488). Ignored for every other field and for the editable path. */
  content?: unknown;
  onChange: (v: string) => void;
  readOnly?: boolean;
  kindHint?: string | null;
  /** `undefined` is a legitimate answer — a panel with no tunable body row —
   *  and `usePanelBodyStyle` already takes it (task 714, where the panel key is
   *  DERIVED from the family's registry row rather than passed as a literal). */
  panelKey: PanelBodyKey | undefined;
  /** This field is the card's PRIMARY field — the first editable one, which a
   *  fresh create drops the caret into (task 1358). */
  primary?: boolean;
}) {
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const onTextareaKeyDown = useTabIndent<HTMLTextAreaElement>();
  const [folded, setFolded] = useState(false);
  const bodyStyle = usePanelBodyStyle(panelKey);
  // A captured passage takes MAIN-TEXT typography wherever it appears (the
  // archive-card treatment), not the panel body face the editable fields use.
  const passageStyle = usePanelBodyStyle("footnote");
  const textareaStyle: React.CSSProperties = FIELDS_WITH_COLOR_CUE.has(field)
    ? { fontFamily: bodyStyle.fontFamily, fontSize: bodyStyle.fontSize }
    : bodyStyle;

  const isSubstantive = FIELDS_WITH_WORD_COUNT.has(field);
  const asPassage = readOnly && field === "original_text";
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <FieldTitleRow
        label={FIELD_LABEL[field]}
        kindHint={kindHint}
        text={value}
        showCopy={isSubstantive}
        showWordCount={isSubstantive}
        folded={folded}
        onToggleFold={() => setFolded((f) => !f)}
      />
      {!folded && asPassage && (
        <CapturedPassage
          latex={value}
          content={content}
          bodyStyle={passageStyle}
          // The textarea's own class string (+ break-words) — see
          // READONLY_ORIGINAL_CLASS, which the comment excerpt cue reads too.
          className={READONLY_ORIGINAL_CLASS}
        />
      )}
      {!folded && !asPassage && (
        <textarea
          ref={taRef}
          {...(primary && !readOnly ? cardPrimaryFieldProps : null)}
          value={value}
          readOnly={readOnly}
          onChange={readOnly ? undefined : (e) => onChange(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={readOnly ? undefined : onTextareaKeyDown}
          placeholder={readOnly ? "" : FIELD_PLACEHOLDER[field]}
          style={textareaStyle}
          className={`card-textarea ${FIELD_TEXTAREA_CLASS[field]}${readOnly ? " cursor-default" : ""}`}
        />
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────
// Pending-changes shared UI. `AppliedRecordBody` renders whenever a card's
// STATUS says `applied` — never gated on the rollout flag, because an applied
// record outlives an opt-out and must stay resolvable (task 716). Its controls
// read `controller.canResolve` (an editor is mounted), not `canProduce`.
// `PendingActionRow` owns EVERY fork a pending card's action can take — the
// rollout flag AND the author — so it is the one door on every surface, and the
// legacy Accept/Reject path lives here too, byte-identical.
// ───────────────────────────────────────────────────────────────────────────

/** The `pending`-status action row — the ONE place either suggestion family
 *  decides what a pending card offers, for EVERY surface (docked / omni /
 *  float / margin) and for BOTH authors.
 *
 *  Flag ON, human  → a single primary **Apply**, which splices in-browser
 *                    through the controller (manual; Phase 2 auto-applies).
 *  Flag ON, AI     → **Insert below** — drop `suggested_text` as a new
 *                    paragraph under the anchor. An AI card's main path is the
 *                    auto-apply driver, so this is the verb the cards it cannot
 *                    reach (no Mode-A anchor) still need.
 *  Flag OFF, either → the legacy **Reject / Accept** pair, byte-identical to
 *                    what the docked host used to wire: Accept = status→accepted
 *                    + the out-of-band AI request, Reject = status→rejected.
 *
 *  TASK 684 — every branch reads the verb from `PendingChangeController`, never
 *  from a per-mount prop. The two families used to carry byte-identical copies
 *  of this fork, and the flag-ON branch additionally required an `onApply` prop
 *  only the docked host passed; omni and float silently fell through to a bare
 *  status write. With the capability resolved from context, a mount site has
 *  nothing left to forget. When no controller is present (a card rendered in
 *  isolation) or it cannot produce, the controls render disabled — the same
 *  defensive shape {@link AppliedRecordBody} already uses.
 *
 *  TASK 695 — and the row takes the CARD, not its id, because "is the machinery
 *  on?" was standing in for "can this card answer the verb?" and they are not
 *  the same question. The second is asked through `suggestionApplicability`,
 *  the predicate `applySuggestion` itself bails on, and its answer both disables
 *  Apply and is SAID under it. Taking the card rather than the id is what makes
 *  that unforgettable at a mount site: there is no spelling of this component
 *  that renders the button without the facts it is gated on.
 *
 *  TASK 716 — and the AUTHOR fork moved in here too. The AI-pending body used to
 *  hand-write its own Insert-below button, which knew nothing about the rollout
 *  flag: with the flag off that button was permanently disabled (its gate read
 *  the flag through the controller), and Accept / Reject lived in the *other*
 *  branch, which an AI card never takes. So every AI suggestion had zero working
 *  buttons under exactly the opt-out the legacy path exists to restore. There is
 *  now ONE row that answers all four cases, and no second place a verb can be
 *  spelled without asking the flag.
 *
 *  `align` is the only per-surface difference: the human field grid puts the row
 *  at its foot ("start"), the minimal AI/applied body puts it in its divider
 *  header ("end"). It moves buttons, never verbs. */
export function PendingActionRow({
  card,
  family,
  align = "start",
}: {
  card: SuggestionLike;
  family: PendingChangeFamily;
  /** Where the buttons sit in their row. Layout only — see above. */
  align?: "start" | "end";
}) {
  const controller = usePendingChangeController();
  const anchorPass = useOptionalCardAnchorPass();
  const id = card.id;
  // "May a NEW pending change be produced?" — the rollout flag's actual
  // subject, and the ONLY question the producing verbs below ask of the app.
  const cannotProduce = !controller || !controller.canProduce;
  const outer = `flex flex-col gap-1${align === "start" ? " pt-1 pr-7" : ""}`;
  const row = `flex gap-1.5${align === "end" ? " items-center justify-end" : ""}`;
  if (canProducePendingChanges()) {
    // TASK 695 — the row asks TWO questions, not one. `cannotProduce` is about
    // the app ("is the pending-changes path available?"); the applicability
    // predicates are about THIS card ("can it answer the verb?"). Only the
    // first was ever asked, so a suggestion with no Mode-A anchor — every card
    // the panel's own "+" makes — rendered a live Apply that returned `skipped`
    // before touching the doc or the card: no splice, no status, no notice,
    // forever. The answer is derived from the SAME predicate the action bails
    // on, so the button and the action cannot drift.
    // TASK 713 — the predicate takes the FAMILY too, because "the replacement
    // is empty" means a cut in Cutter and an unfinished draft in Revisions.
    // TASK 716 — and which predicate depends on the AUTHOR, because an AI card
    // offers Insert-below where a human card offers Apply.
    // TASK 1506 — and "has an anchor" is the AUTHORITY's answer (the block
    // the card's marker is drawn beside), not the card's first stored pid.
    const isAi = card.author === "ai";
    const anchorBlock = suggestionAnchorBlock(card, anchorPass);
    const applicability = isAi
      ? suggestionInsertability(card, anchorBlock)
      : suggestionApplicability(card, family, anchorBlock);
    const blockedReason = applicability.canApply
      ? null
      : SUGGESTION_BLOCK_TEXT[applicability.reason];
    return (
      <div className={outer}>
        <div className={row}>
          <Button
            variant="warm"
            size="sm"
            disabled={cannotProduce || blockedReason !== null}
            data-hint={
              blockedReason ??
              (isAi
                ? "Insert the suggestion as a new paragraph below"
                : undefined)
            }
            data-hint-pos={isAi ? "above" : undefined}
            onMouseDown={isAi ? (e) => e.stopPropagation() : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (isAi) controller?.insertBelow(family, id);
              else controller?.apply(family, id);
            }}
          >
            {isAi ? "Insert below" : "Apply"}
          </Button>
        </div>
        {/* The refusal is SAID, not merely enforced: a disabled button with no
            reason is the same silence one step further back. */}
        {blockedReason && (
          <p
            data-testid={isAi ? "pending-insert-blocked" : "pending-apply-blocked"}
            className="text-2xs leading-snug text-[var(--muted)]"
          >
            {blockedReason}
          </p>
        )}
      </div>
    );
  }
  // FLAG OFF — the legacy pair, for EVERY author (task 716). Gated on the
  // controller's presence: neither verb touches the document (Accept is a
  // status write plus an out-of-band AI request), so neither needs an editor.
  // TASK 957 — and Accept asks the same family-aware landing question Apply
  // does. An Accept on an empty revision draft queued `REPLACEMENT: ` and the
  // agent's accept executed it as a DELETE of the passage; the reason is said
  // in the same words as flag-ON Apply's refusal.
  const acceptBlocked = suggestionLacksReplacement(card, family)
    ? SUGGESTION_BLOCK_TEXT["no-replacement"]
    : null;
  return (
    <div className={outer}>
      <div className={row}>
        <Button
          variant="danger"
          size="sm"
          disabled={!controller}
          onClick={(e) => {
            e.stopPropagation();
            controller?.reject(family, id);
          }}
        >
          Reject
        </Button>
        <Button
          variant="warm"
          size="sm"
          disabled={!controller || acceptBlocked !== null}
          data-hint={acceptBlocked ?? undefined}
          onClick={(e) => {
            e.stopPropagation();
            controller?.accept(family, id);
          }}
        >
          Accept
        </Button>
      </div>
      {acceptBlocked && (
        <p
          data-testid="pending-accept-blocked"
          className="text-2xs leading-snug text-[var(--muted)]"
        >
          {acceptBlocked}
        </p>
      )}
    </div>
  );
}

/** The body of an `applied`-status card — the SURVIVING ORIGINAL-RECORD, now a
 *  3-axis control surface. Renders identically docked, in omni, and in a float,
 *  as stacked rows:
 *    1. actions — a NON-committing Original / Suggested preview toggle (flips the
 *       LIVE doc text in place, no commit) + a Check (keep) / Cross (dismiss)
 *       icon pair (the two commit decisions).
 *    2. explanation — the card's `explanation` ("what Claude did and why"),
 *       ALWAYS visible when present (omitted when empty).
 *    3. an "Original text" label + chevron disclosure (collapsed by default).
 *    4. only when expanded — the original paragraph rendered as bare read-only
 *       main-text through the shared `captured-passage` door (task 488).
 *
 *  Every action routes through the `PendingChangeController` context (not
 *  per-mount callbacks), so the SAME card works on every surface — omni/float no
 *  longer fall back to the legacy field-view. When no controller is present or
 *  it cannot RESOLVE (no editor), the controls render disabled (defensive) —
 *  never on the rollout flag, see task 716. The active preview segment
 *  reflects `usePreviewDir(docId, id)` (a transient store, never persisted). `panelKey`
 *  picks the per-panel body typography; `family` tags every action so the
 *  controller tokens the right in-text mark.
 *
 *  `cardKind` / `panelKey` / `themeKey` were declared here and destructured by
 *  nothing — three facets with no reader (task 493, the WIRE-it-or-DELETE-it
 *  rule). Two of them restated a fact `CARD_REGISTRY[kind].themeKey` already
 *  owns, at the two call sites, as literals. Deleted rather than left standing:
 *  a prop the type still has is a prop a future renderer reads, and this one
 *  would have read a second copy of the accent binding. */
export function AppliedRecordBody({
  id,
  originalText,
  originalContent,
  explanation,
  family,
  panelKey,
}: {
  id: string;
  originalText: string;
  /** The rich capture behind the original, when the card has one (task 488) —
   *  preferred over re-parsing the bytes. */
  originalContent?: unknown;
  /** The card's `explanation` — "what Claude did and why". Rendered always-on
   *  above the Original foldout; omitted when empty/whitespace. */
  explanation?: string;
  family: PendingChangeFamily;
  /** The family's panel body key — the explanation's typography (see below). */
  panelKey: PanelBodyKey | undefined;
}) {
  const controller = usePendingChangeController();
  // Keyed by the controller's paper (task 1455): a card id is unique only
  // within one paper, and N papers are warm at once.
  const previewDir = usePreviewDir(controller?.docId ?? null, id);
  const [showOriginal, setShowOriginal] = useState(false);
  // RESOLUTION, not production (task 716): these controls finish a change that
  // ALREADY landed, so they ask `canResolve` (an editor is mounted) and never
  // the rollout flag. Gating them on the flag is what stranded a blue range in
  // the manuscript the moment a user opted out.
  const disabled = !controller || !controller.canResolve;
  // The original renders with the FOOTNOTE typography (per the footnote styling
  // guide) — same as footnote/archive card bodies — not the revision panel body.
  const bodyStyle = usePanelBodyStyle("footnote");
  // The EXPLANATION is not main text (STYLE_GUIDE "Card body typography — the
  // two-class rule"): it takes the panel body face, exactly as `FieldBlock`
  // renders the same field on a human draft (task 2026-12-09-1753 — it used
  // to read `bodyStyle` and so switched to footnote serif on these branches).
  const explanationStyle = usePanelBodyStyle(panelKey);
  const hasExplanation = !!explanation && explanation.trim().length > 0;
  return (
    <div
      className={`${PANEL.cardBody} space-y-1.5`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Row 1 — actions: the preview toggle (left) + Check / Cross commit icons
          (right), with a thin divider beneath. */}
      <div className="flex items-center gap-1.5 pb-1.5 border-b border-[var(--border)]">
        {/* NON-committing Original / Suggested preview toggle (flips the LIVE
            doc text so you can compare in place; never commits). */}
        <SegmentedToggle
          ariaLabel="Preview toggle"
          size="sm"
          value={previewDir}
          disabled={disabled}
          // The card header owns a lift gesture — a press here must not reach it.
          isolatePointer
          onChange={(dir) =>
            dir === "original"
              ? controller?.previewOriginal(family, id)
              : controller?.previewSuggested(family, id)
          }
          options={[
            { value: "original", label: "Original", ariaLabel: "Preview original" },
            { value: "suggested", label: "Suggested", ariaLabel: "Preview suggested" },
          ]}
        />
        {/* The Keep / Dismiss pair — the SHARED control, mounted here and by
            the margin `PendingChangePill`. `"inside-lifting-card"` is the
            pointer policy this surface needs: the card header owns a lift
            gesture, so a mousedown must not reach it. */}
        <div className="ml-auto flex items-center gap-1">
          <CommitActions
            onKeep={() => controller?.keep(family, id)}
            onDismiss={() => controller?.dismiss(family, id)}
            disabled={disabled}
            pointerPolicy="inside-lifting-card"
          />
        </div>
      </div>
      {/* Row 2 — explanation (what Claude did and why), always visible when
          present, positioned under the actions and above the Original foldout. */}
      {hasExplanation && (
        <div
          data-applied-explanation
          className="break-words text-ink-body"
          style={explanationStyle}
        >
          {explanation}
        </div>
      )}
      {/* Row 3 — "Original text" label + chevron disclosure. */}
      <PodDisclosure
        expanded={showOriginal}
        onToggle={() => setShowOriginal((v) => !v)}
        chevron="trailing"
        className="card-meta-label hover:text-ink-strong"
      >
        Original text
      </PodDisclosure>
      {/* Row 4 — the original paragraph, bare, as it reads in the main text. */}
      {showOriginal && (
        <CapturedPassage
          latex={originalText}
          content={originalContent}
          bodyStyle={bodyStyle}
          className="break-words"
        />
      )}
    </div>
  );
}

/** The body of a `pending`-status AI suggestion card — the RETIRED-4-FIELD
 *  replacement. An AI card never shows the editable `original_text` /
 *  `suggested_text` / `explanation` / `user_text` grid (that grid is the
 *  legitimate composition surface for a HUMAN draft only). Instead this mirrors
 *  {@link AppliedRecordBody}'s minimal read-only shape — an "Insert below" action
 *  row, the always-on `explanation`, and the Original-text foldout — carrying the
 *  ONE verb an un-appliable AI suggestion needs: drop `suggested_text` as a new
 *  paragraph below the anchor.
 *
 *  Every action routes through the shared `PendingChangeController` context (like
 *  AppliedRecordBody), so the SAME card renders on every surface (docked / omni /
 *  float) without per-mount callbacks. When no controller is present or it cannot
 *  produce, the button renders disabled (defensive).
 *
 *  TASK 716 — the action row itself is {@link PendingActionRow}, not a button
 *  written here. This body used to hand-write its own Insert-below, which knew
 *  nothing about the rollout flag: with `virgil:pending-changes` opted out the
 *  button was dead (its gate read the flag) and the legacy Accept / Reject pair
 *  lived in the branch an AI card never takes, so an AI suggestion had NO working
 *  verb under exactly the opt-out the legacy path exists for. One row, all four
 *  (flag × author) cases, one place the flag is asked.
 *
 *  TASK 713 — and it takes the CARD, for the same reason `PendingActionRow`
 *  does. Insert-below was gated on `suggestedText.trim().length > 0` — a second,
 *  hand-written condition that knew nothing about the anchor, while
 *  `insertSuggestionBelow` bails on a missing one and returns `false` with no
 *  status write and no notice. An unanchored AI pending card therefore showed a
 *  live "Insert below" that did nothing, forever. Both now read
 *  `suggestionInsertability`, and the refusal is SAID beneath the button rather
 *  than standing in for it. */
export function PendingAiRecordBody({
  card,
  originalContent,
  explanation,
  family,
  panelKey,
}: {
  /** The AI-authored pending suggestion. Carries the anchor links and BOTH
   *  replacement fields the insert verb's gate reads — there is no spelling of
   *  this component that renders the button without them. */
  card: SuggestionLike;
  /** The rich capture behind the original, when the card has one (task 488) —
   *  preferred over re-parsing the bytes. */
  originalContent?: unknown;
  /** The card's `explanation` — "what Claude drafted and why". Always-on above
   *  the Original foldout; omitted when empty/whitespace. */
  explanation?: string;
  family: PendingChangeFamily;
  /** The family's panel body key — the explanation's typography (see below). */
  panelKey: PanelBodyKey | undefined;
}) {
  const [showOriginal, setShowOriginal] = useState(false);
  const originalText = card.original_text;
  // Original renders with the FOOTNOTE typography (per the footnote styling
  // guide) — matching AppliedRecordBody.
  const bodyStyle = usePanelBodyStyle("footnote");
  // The EXPLANATION is not main text (STYLE_GUIDE "Card body typography — the
  // two-class rule"): it takes the panel body face, exactly as `FieldBlock`
  // renders the same field on a human draft (task 2026-12-09-1753 — it used
  // to read `bodyStyle` and so switched to footnote serif on these branches).
  const explanationStyle = usePanelBodyStyle(panelKey);
  const hasExplanation = !!explanation && explanation.trim().length > 0;
  return (
    <div
      className={`${PANEL.cardBody} space-y-1.5`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Row 1 — the pending card's action, through the ONE row that owns every
          fork (task 716): flag-ON it is Insert below, flag-OFF the legacy
          Reject / Accept pair. A card that cannot answer the verb keeps the
          button, DISABLED, and says why — hiding it (or offering a live one that
          no-ops) is the same silence. Only the divider chrome lives here. */}
      <div className="flex flex-col gap-1 pb-1.5 border-b border-[var(--border)] min-h-[28px]">
        <PendingActionRow card={card} family={family} align="end" />
      </div>
      {/* Row 2 — explanation (what Claude drafted and why), always visible when
          present, above the Original foldout. */}
      {hasExplanation && (
        <div
          data-applied-explanation
          className="break-words text-ink-body"
          style={explanationStyle}
        >
          {explanation}
        </div>
      )}
      {/* Row 3 — "Original text" label + chevron disclosure (collapsed default). */}
      <PodDisclosure
        expanded={showOriginal}
        onToggle={() => setShowOriginal((v) => !v)}
        chevron="trailing"
        className="card-meta-label hover:text-ink-strong"
      >
        Original text
      </PodDisclosure>
      {/* Row 4 — the original paragraph, bare, as it reads in the main text. */}
      {showOriginal && (
        <CapturedPassage
          latex={originalText}
          content={originalContent}
          bodyStyle={bodyStyle}
          className="break-words"
        />
      )}
    </div>
  );
}

/** The body of a `stale`-status card: a quiet notice that the paragraph drifted
 *  since the suggestion was drafted, with Dismiss (status→rejected) and a
 *  disabled "Re-draft" affordance (a later phase will re-draft). No doc
 *  mutation. Dismiss routes through the controller like every other verb a
 *  suggestion card aims at a card's status (task 684) — it used to be handed
 *  the pending card's `onReject` prop, which only the docked host passed. */
export function StaleNotice({
  id,
  family,
}: {
  id: string;
  family: PendingChangeFamily;
}) {
  const controller = usePendingChangeController();
  return (
    <div
      className={`${PANEL.cardBody} space-y-2`}
      onClick={(e) => e.stopPropagation()}
    >
      <p className="text-xs text-ink-subtle">
        This paragraph changed since the suggestion was drafted, so it can no
        longer be applied as-is.
      </p>
      <div className="flex gap-1.5 pt-1 pr-7">
        <Button
          variant="ghost"
          size="sm"
          disabled={!controller}
          onClick={(e) => {
            e.stopPropagation();
            controller?.reject(family, id);
          }}
        >
          Dismiss
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled
          data-hint="Re-drafting arrives in a later phase"
        >
          Re-draft
        </Button>
      </div>
    </div>
  );
}
