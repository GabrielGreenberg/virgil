"use client";

import { cardBodyRoomRef } from "@/lib/card-body-room";
import React, { useState, useCallback, useEffect, useMemo } from "react";
import type { BibEntry } from "@/lib/types";
import type { SaveBibEntry } from "@/hooks/useCitations";
import type { RequestBibReview } from "@/hooks/useBibReview";
import { bibFieldDisplay } from "@/lib/bib-parser";
import { PanelCard, PANEL, PodDisclosure, Button, CardJumpTarget, cardTitleStyle, cardBodyScroll, ItemMenu } from "./panel-primitives";
import { MenuActionRow } from "@/components/menu/MenuActionRow";
import { Input } from "./field-primitives";
import { useCardKindTheme } from "@/cards/use-card-kind-theme";
import { usePanelBodyStyle } from "@/hooks/usePanelTypography";
import { usePoppedCards } from "@/hooks/usePoppedCards";
import { startBibEntryDrag } from "./bib-entry-drag";
import { popKey as buildPopKey } from "@/panels/panel-registry";
import { AMBER_ATTENTION_CALLOUT, AMBER_ATTENTION_INK } from "@/panels/_shared/amber-attention";
import { sanitizeAnnotationHtml } from "@/lib/sanitize-html";
import { annotationHtmlToRich, richToAnnotationHtml } from "@/lib/annotation-html";
import RichTextField from "@/components/RichTextField";
import type { JSONContent } from "@tiptap/react";
import { iconHint } from "@/components/Hint";
import { bibAddressOf } from "@/lib/bib-address";
import {
  ReviewRequestChip,
  ReviewRequestStrip,
  useReviewRequestComposer,
} from "@/components/bib-review-request";
import { validateBibEntryHeadChange } from "@/lib/bib-entry-head";
import { useCopyFlash } from "@/hooks/useCopyFlash";
import { useEditorChrome } from "@/components/editor-layout/chrome-context";
import {
  isBibFileWriteAllowed,
  isSidecarWriteAllowed,
  type EditorChromeConfig,
} from "@/components/editor-layout/chrome-config";
import { didBibSaveLand, bibSaveRefusalReason } from "@/lib/project-bib";
import type { BibEditState } from "@/lib/bib-edit-rebase";
import { isCancelEscape, swallowRepeatsUntilKeyup } from "@/lib/key-intent";
import { chordPress, FIELD_COMMIT_SHORTCUT } from "@/lib/portable-chord";
import { CheckIcon } from "@/components/icons/CheckIcon";
import { CloseIcon } from "@/components/icons/CloseIcon";
import { CopyIcon } from "@/components/icons/CopyIcon";
import { StepCaret } from "@/components/icons/StepCaret";

export interface BibEntryCardProps {
  entry: BibEntry;
  isSelected: boolean;
  onClick: () => void;
  /**
   * SELECT this entry and nothing else — no toggle, no focus move, no scroll
   * (task 1410). PanelCard fires it from its root capture phase when a
   * pointer-down or focus lands in one of the card's content fields
   * (`onSelectOnly`, task 1357's one rule), so typing into a popped-out
   * card's annotation or BibTeX fields selects the card it is typing in.
   * Omitted by a host whose card has no selection of its own (the Citations
   * card's embedded preview).
   */
  onSelect?: () => void;
  // BIB-F1-02 (audit-confirmed dead surface, removed): a `getFormattedBib`
  // prop implied a CSL-formatted reference preview inside the bib card, but
  // no such preview was ever built — the prop was destructured and never
  // read. (The genuine formatted-bib preview lives in the Citations card,
  // which keeps its own `getFormattedBib`.) Backlog: see MEMO_BUG_BACKLOG.md
  // if a CSL preview in the Bibliography card is later wanted.
  getAnnotation: (key: string) => string;
  setAnnotation: (key: string, text: string) => void;
  onRequestReview: RequestBibReview;
  onCancelReview: (bibKey: string, type: "fields" | "notes") => void;
  getReviewStatus: (bibKey: string, type: "fields" | "notes") => "none" | "pending" | "complete";
  /** The note a PENDING request was sent with, read back from the persisted
   *  row (task 981) — so the strip shows what the skill will receive. */
  getReviewNotes?: (bibKey: string, type: "fields" | "notes") => string | undefined;
  /**
   * Save this entry — ONE write for the whole gesture (task 691). Takes the
   * ENTRY, not its citekey (task 690): a citekey names as many blocks as carry
   * it, and the mutator used to rewrite all of them, so editing the one card
   * the panel showed destroyed a second, hidden block's fields.
   *
   * The editor used to fire TWO of these — a set-all field write, then a
   * head write — which raced in the `.bib`'s serial queue and could drop the
   * field edits silently. There is one door now, so it cannot.
   */
  onSaveBibEntry: SaveBibEntry;
  /** `current` is the current citation's position in the live list, −1 when
   *  none is current or it was deleted (shown as "–"; task 1662). */
  occurrenceInfo?: { total: number; current: number; onCycle: (delta: 1 | -1) => void };
  /** Bib entries list — needed for formatMinimalCitation in drag ghost. */
  bibEntries?: BibEntry[];
  /** Whether this entry is cited in the document. */
  isCited?: boolean;
  /** Called when user clicks the target icon to jump to this entry in the text. Only shown when selected. */
  onJump?: (sourceEl: HTMLElement | null) => void;
  /** Whether this card is currently rendered in a floating window. */
  isPoppedOut?: boolean;
  /** Render ONE part of the card inline, without its chrome — the tool
   *  gutter's compact bibliography view opens them one at a time: "fields"
   *  (the entry editor, already editing), "notes" (the annotation) or
   *  "review" (Check with Claude, for the fields and the note). */
  section?: "fields" | "notes" | "review";
  /** Meta block stacked BELOW the title line (layers 2 + 3 of the card:
   *  library membership chips, then the verification / processing-tier
   *  status row). Supplied by the Bibliography panel so this component stays
   *  agnostic of the Library feature — it just renders the node in a column
   *  under the title. Replaces the old single-row `libraryChip`, which
   *  competed with the title for horizontal space and collapsed at narrow
   *  widths. */
  headerMeta?: React.ReactNode;
  /** Optional Add-to-local affordance for global search results. When set,
   *  renders a small "Add" / "Added" pill in the card header. */
  addAction?: { onAdd: () => void; alreadyAdded: boolean };
  /**
   * Present ⇒ this card is a PREVIEW of a record that does not belong to this
   * paper — today, a central-library (`master.bib`) search result — and the
   * whole write surface is withheld, with `reason` shown in its place
   * (task 692).
   *
   * Every write this card can perform is addressed by `entry.key` into THIS
   * paper's stores: the `.bib` save, the annotation, the review requests. On a
   * library result that address is either NOTHING (the citekey is not in the
   * local bib — the edit vanished with no feedback) or, worse, a DIFFERENT
   * record (the citekey is local, so a set-all Save from a library-seeded
   * editor overwrote the paper's own entry, deleting every field the library
   * copy lacked). The card is what knows which affordances write, so the card
   * is where the question is answered — ONCE, not per affordance: the
   * callbacks are reachable only through `writes`, which is `null` here, so a
   * write surface added later cannot reach one without answering it.
   *
   * It also withholds the two doors that lead BACK to a writable card: the
   * drag (a `\cite{}` for a key the paper's bibliography does not hold) and
   * the pop-out identity (`registerCardFloatable("bib")` resolves an id
   * against the LOCAL entries, so lifting a library result opened either a
   * blank float or a fully-writable card for whichever local entry shared its
   * citekey — the cross-target write again, one gesture further out).
   */
  readOnly?: { reason: string };
  /**
   * Delete this entry's block from `references.bib` (task 953) — the card's
   * header menu offers "Delete entry" when present. The host owns the write
   * and the Undo (it outlives this card, which unmounts the moment the entry
   * leaves the list).
   */
  onDeleteEntry?: () => void;
  /**
   * Why this entry may NOT be deleted (`bibDeleteRefusal` — it is cited, or
   * another entry names it as a crossref/xref/xdata parent, and no other block
   * carries its key), shown on the DISABLED item. `null` or
   * absent ⇒ deletable.
   */
  deleteRefusal?: string | null;
}

/** The review-request queue's sidecar — the file the host must permit. */
const BIB_REVIEW_SIDECAR = "bib-review-requests.json";

/** The annotation store's sidecar (`useAnnotations`) — the file the host must
 *  permit before the Annotations editor is offered (task 1186). */
const BIB_ANNOTATIONS_SIDECAR = "annotations.json";

/** The entry's own `.bib` — not a sidecar, so it has its own permit. */
const BIB_FILE = Symbol("bib-file");

/**
 * Every write door this card holds → the PERSISTED TARGET the host must permit
 * (task 1186). `writes` is built by reading this table, so each door's host
 * permit is DERIVED from what it writes rather than hand-written per door —
 * which is how task 1158 gated three doors and left the fourth
 * (`setAnnotation`) offered in the Library Reader, where `annotations.json` is
 * refused: the user typed an annotation, saw it, and lost it on reload. A new
 * door is added HERE, naming its target, or `writes` has no slot for it.
 */
const BIB_CARD_DOOR_TARGETS = {
  save: BIB_FILE,
  delete: BIB_FILE,
  setAnnotation: BIB_ANNOTATIONS_SIDECAR,
  requestReview: BIB_REVIEW_SIDECAR,
  cancelReview: BIB_REVIEW_SIDECAR,
} as const;

type BibCardDoor = keyof typeof BIB_CARD_DOOR_TARGETS;

/** May this host persist what `door` writes? */
function hostPermitsDoor(chrome: EditorChromeConfig, door: BibCardDoor): boolean {
  const target = BIB_CARD_DOOR_TARGETS[door];
  return target === BIB_FILE
    ? isBibFileWriteAllowed(chrome)
    : isSidecarWriteAllowed(chrome, target);
}

/** Said where "Edit entry" would be on a host whose `.bib` is not writable. */
const BIB_HOST_READ_ONLY_REASON =
  "Read-only here — this paper's bibliography is managed by the library.";

/** Said under a stored annotation on a host that will not persist one. */
const BIB_ANNOTATION_READ_ONLY_REASON =
  "Read-only here — annotations can't be saved in this view.";

/* ── Rich-text annotation editor ──────────────────────────────────── */
//
// Task 952: the annotation is edited in the SHARED `RichTextField` — the same
// TipTap stack and the same toolbar as footnote/note bodies — not a hand-rolled
// contentEditable driven by the deprecated `document.execCommand`, whose
// toolbar had drifted from the shared one (no focus ring on four of five
// buttons, no small caps, no disabled state). One editor stack, one toolbar.
//
// The value is still stored as sanitized HTML (`annotations.json`, keyed by
// uid); `annotation-html.ts` is the bridge at the field boundary, one door
// each way, with `sanitizeAnnotationHtml` on both (BIB-F5-01 — the stored
// string is untrusted; a paste is parsed by the schema, never `innerHTML`'d).
//
// C4 (BIB-F8-01 / BIB-F8-02) contracts, now held by `RichTextField` itself:
//   • FLUSH on blur AND unmount — the debounce never outlives the field.
//   • RE-SEED from the controlled `content` when another surface (the docked
//     card ⇄ the popped float) writes the same entry — but never while THIS
//     field is focused (that would stomp the caret); an entry switch
//     (`instanceKey` = the citekey) remounts, so it always re-seeds.
/** Never called — the read-only field's `onChange` (it cannot edit). */
const NO_ANNOTATION_WRITE = () => {};

function AnnotationEditor({
  bibKey, content, onUpdate,
}: {
  bibKey: string;
  content: string;
  /** `null` ⇒ the host will not persist `annotations.json` (task 1186): the
   *  stored annotation still READS, but the field accepts no typing — an
   *  editable field here looked saved and was gone on reload. */
  onUpdate: ((key: string, html: string) => void) | null;
}) {
  const [focused, setFocused] = useState(false);
  // The read door — sanitized once per stored value, not per render.
  const value = useMemo(() => annotationHtmlToRich(content), [content]);
  // The write door. Bound to `bibKey` through the closure, and RichTextField
  // flushes a pending edit to the OUTGOING handler on a key change, so an edit
  // can never land on the next entry.
  const handleChange = useCallback(
    (json: JSONContent) => onUpdate?.(bibKey, sanitizeAnnotationHtml(richToAnnotationHtml(json))),
    [bibKey, onUpdate],
  );
  const handleFocusChange = useCallback((f: boolean) => setFocused(f), []);

  return (
    <div className="px-3 py-2 text-sm leading-relaxed" onClick={(e) => e.stopPropagation()}>
      <RichTextField
        value={value}
        instanceKey={bibKey}
        onChange={onUpdate ? handleChange : NO_ANNOTATION_WRITE}
        onFocusChange={handleFocusChange}
        placeholder="Write an annotation for this reference..."
        variant="note"
        panelKey="bib"
        editable={onUpdate !== null}
        hideToolbar={!onUpdate || !focused}
      />
    </div>
  );
}

/* ── BibEntryCard ─────────────────────────────────────────────────── */
export default function BibEntryCard({
  entry, isSelected, onClick, onSelect, getAnnotation, setAnnotation,
  onRequestReview, onCancelReview, getReviewStatus, getReviewNotes, onSaveBibEntry,
  occurrenceInfo, bibEntries, isCited = true, onJump,
  isPoppedOut, headerMeta, addAction, readOnly, section,
  onDeleteEntry, deleteRefusal,
}: BibEntryCardProps) {
  /**
   * THE gate (task 692). Every write callback this card holds is reachable
   * only through here, and here is `null` on a preview card — so "may this
   * card write to the paper?" is asked once, structurally, instead of being
   * re-answered (or forgotten) by each affordance. A new write surface that
   * reaches for `onSaveBibEntry` directly is the defect; reaching through
   * `writes` makes the compiler ask the question.
   */
  const chrome = useEditorChrome();
  const writes = readOnly
    ? null
    : {
        // Per-door HOST writability (task 1158), read from the host's own
        // declaration rather than only the preview flag: the Library Reader
        // mounts this card over a `library-paper:` doc whose `.bib` and
        // `bib-review-requests.json` its storage funnel refuses — Edit entry
        // and Request review were offered there, accepted the user's typing,
        // and lost it to a silent `read-only` roll-back. A door the host will
        // not honour is withheld, not offered.
        //
        // Task 1186: each door's permit is read from `BIB_CARD_DOOR_TARGETS`
        // (door → what it persists), never written by hand — 1158's
        // hand-written permits missed `setAnnotation`.
        save: hostPermitsDoor(chrome, "save") ? onSaveBibEntry : null,
        delete: hostPermitsDoor(chrome, "delete") ? onDeleteEntry ?? null : null,
        setAnnotation: hostPermitsDoor(chrome, "setAnnotation") ? setAnnotation : null,
        requestReview: hostPermitsDoor(chrome, "requestReview") ? onRequestReview : null,
        cancelReview: hostPermitsDoor(chrome, "cancelReview") ? onCancelReview : null,
      } satisfies Record<BibCardDoor, unknown>;
  /** A preview card never drags: its `\cite{key}` would name a key this
   *  paper's `references.bib` does not hold. (This was a separate `draggable`
   *  prop whose only producer was the same preview flag — one fact, one
   *  switch.) */
  const draggable = !readOnly;
  const popped = usePoppedCards();
  /** No float IDENTITY for a preview card — `canLift` clause 1 reads exactly
   *  this, so withholding it is the registry's own "not poppable" answer. */
  const popKey = readOnly ? undefined : buildPopKey("bibliography", entry.key);
  const theme = useCardKindTheme("bib");
  const bibBodyStyle = usePanelBodyStyle("bib");
  // Per-entry state
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [annotationOpen, setAnnotationOpen] = useState(false);
  const [editingBib, setEditingBib] = useState(false);
  const [editBibFields, setEditBibFields] = useState<Record<string, string>>({});
  const [editBibType, setEditBibType] = useState("");
  const [editBibKey, setEditBibKey] = useState("");
  // What the editor OPENED on (task 1359). Save sends its edits as a delta
  // against this, rebased onto the live entry, so a change another writer
  // made while the editor was open is kept rather than reverted.
  const [editBibSeed, setEditBibSeed] = useState<BibEditState | null>(null);
  const [showBibWarning, setShowBibWarning] = useState(false);
  // A Save in flight, and why the last one did not land (task 1158). The
  // editor stays open — typed fields intact — until the door says LANDED.
  const [savingBib, setSavingBib] = useState(false);
  const [saveBibError, setSaveBibError] = useState<string | null>(null);
  const { copied, copy } = useCopyFlash();

  // DISPLAY — projected through the bib-row door (task 409), so `L{\'o}pez`
  // and `\&` read as characters here exactly as they do in body text. The
  // RAW field bytes are still what the fields pod below shows and what the
  // editor seeds from; nothing projected is ever written back.
  const author = bibFieldDisplay(entry, "author") || "";
  const year = bibFieldDisplay(entry, "year") || bibFieldDisplay(entry, "date") || "";
  const title = bibFieldDisplay(entry, "title") || "";
  const annotation = getAnnotation(entry.key);
  const fieldsReviewStatus = getReviewStatus(entry.key, "fields");
  const notesReviewStatus = getReviewStatus(entry.key, "notes");
  // THE review-request control (task 981) — compose-then-send, one state
  // machine for both pods. A review request is a WRITE (it mints an AI request
  // against this paper's inbox), so its doors come through `writes`: a preview
  // card hands over null and the composer can mint nothing.
  const reviewComposer = useReviewRequestComposer({
    bibKey: entry.key,
    request: writes?.requestReview ?? null,
    cancel: writes?.cancelReview ?? null,
    getStatus: getReviewStatus,
    onOpen: (type) => (type === "fields" ? setFieldsOpen(true) : setAnnotationOpen(true)),
  });

  /**
   * Is the head the user has typed writable to `references.bib`? Read twice —
   * once to disable Save (and say why), once inside `commitEditBib` — so the
   * rule is never re-derived, and the control the user is looking at reflects
   * the same answer the write door will give (task 690).
   *
   * `self` is this entry's address, so "the key you already have" is not a
   * collision while "the key that other block has" is.
   */
  const headCheck = useMemo(() => {
    if (!editingBib) return { ok: true } as const;
    const entries = bibEntries ?? [];
    // Measured against the head the entry ALREADY has (task 691), so Save is
    // disabled for what this edit changes and not for what it inherits — a
    // `references.bib` may legally hold two blocks under one citekey, and the
    // absolute check called that a collision, refusing to write the FIELDS of
    // either duplicate.
    return validateBibEntryHeadChange(
      { key: entry.key, type: entry.type },
      { key: editBibKey, type: editBibType },
      { entries, self: bibAddressOf(entries, entry) },
    );
  }, [editingBib, editBibKey, editBibType, bibEntries, entry]);

  // The SEED belongs to the edit SESSION (task 1661), not to whichever
  // surface asked for the editor: a session already open is never re-seeded,
  // because its fields are the ONLY copy of what the user typed (task 1158).
  // It ends only through its own endings — Save landed, or Cancel/Escape.
  // The gutter's compact view used to re-seed on every return to its "Edit
  // entry" section while the draft sat hidden, silently reverting each field
  // and wiping a save refusal the user had not seen.
  const startEditBib = () => {
    if (editingBib) return;
    setEditingBib(true);
    setEditBibFields({ ...entry.fields });
    setEditBibType(entry.type);
    setEditBibKey(entry.key);
    setEditBibSeed({ key: entry.key, type: entry.type, fields: { ...entry.fields } });
    setShowBibWarning(true);
    setSaveBibError(null);
  };
  const commitEditBib = () => {
    // The gate, read where the write actually happens (task 692). The editor
    // that reaches this is not rendered on a preview card at all, so this is
    // belt-and-braces — but it is the compiler's belt: `writes.save` cannot be
    // called without it.
    if (!writes?.save || savingBib) return;
    // THE door (task 690). Save used to accept anything the two free-text
    // boxes held: an empty `@type` wrote `@{key,…}` — a block Virgil's own
    // extractor cannot read back, so the next parse dropped the entry and the
    // write after that removed it from the user's only copy — and a citekey
    // that already named another entry silently fused the two.
    if (!headCheck.ok) return;
    // ONE write for the whole gesture (task 691). This used to be two — a
    // set-all field write, then a head write whenever the key or type had
    // changed — issued back-to-back with nothing awaited between them. They
    // reached the `.bib`'s serial queue in whatever order their (IO-costing)
    // queue keys resolved, and when the rename won, the field write addressed
    // an entry that no longer had that key, matched nothing, and was declined
    // in silence.
    //
    // The editor's `editBibFields` is the COMPLETE intended field set (seeded
    // from `entry.fields`, edited in place), so a field the user cleared must
    // be deleted, not silently retained (BIB-A3-02). But it is that set AS OF
    // THE SEED (task 1359): Save hands the seed along as `base`, and the door
    // rebases the edit onto the live entry — a field, `@type` or citekey an
    // agent, the code view or a peer window changed meanwhile is KEPT, and a
    // part both sides changed is refused as a `conflict` (editor stays open).
    //
    // CLOSE ON LANDED, never on the click (task 1158). The editor's state is
    // the ONLY copy of what the user typed: the optimistic view rolls back on
    // a refusal (a library paper's read-only `.bib`, an unbalanced neighbour
    // the splice will not rewrite, an entry that vanished), so closing first
    // destroyed every edited field — silently, for the unvoiced kinds.
    setSavingBib(true);
    setSaveBibError(null);
    void writes
      .save(entry, {
        fields: editBibFields,
        type: editBibType.trim(),
        key: editBibKey.trim(),
        ...(editBibSeed ? { base: editBibSeed } : {}),
      })
      .then(
        (result) => {
          setSavingBib(false);
          if (didBibSaveLand(result)) {
            setEditingBib(false);
            setShowBibWarning(false);
          } else {
            setSaveBibError(bibSaveRefusalReason(result));
          }
        },
        // A save that REJECTS (task 1522) is a refusal like any other: it
        // releases the in-flight lock and says why, beside the still-open
        // draft. Without this the lock stayed set and Save stayed disabled
        // until remount.
        (err: unknown) => {
          setSavingBib(false);
          setSaveBibError(
            `references.bib was not changed: ${err instanceof Error ? err.message : String(err)}`,
          );
        },
      );
  };
  // CANCEL is unreachable while a save is in flight (task 1522). The write is
  // already on the `.bib`'s serial queue and cannot be un-sent — a citekey
  // rename and its `\cite` rewrite land regardless — so a Cancel then closed
  // the editor over a write still landing, and a REFUSAL reported to a closed
  // editor: the reason went unseen and the draft (task 1158's only copy) was
  // gone. The button is disabled and Escape is a no-op until the result is in.
  const cancelEditBib = () => {
    if (savingBib) return;
    setEditingBib(false);
    setShowBibWarning(false);
    setSaveBibError(null);
  };
  /** The editor's keyboard endings (task 1522; law: Escape means cancel) —
   *  the same two channels its buttons carry, spelled by the shared
   *  predicates: Escape CANCELS (a no-op while a save is in flight), ⌘/Ctrl+
   *  Enter COMMITS (a held chord saves once; `commitEditBib` keeps its own
   *  head-check and in-flight gates). Bound on the editor's container so every
   *  field — `@type`, key, each value — answers both. */
  const onEditBibKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isCancelEscape(e)) {
      e.preventDefault();
      e.stopPropagation();
      // Closes a surface holding a draft: the first press answers, a held
      // Escape's repeats are swallowed so they cannot go on to close the
      // enclosing card / float (task 1448's repeat doctrine).
      if (e.repeat) return;
      swallowRepeatsUntilKeyup(e);
      cancelEditBib();
      return;
    }
    // dialog-posture: field — element-scoped; fires only inside its own field.
    const press = chordPress(e, FIELD_COMMIT_SHORTCUT);
    if (!press) return;
    e.preventDefault();
    if (press === "held") return;
    commitEditBib();
  };
  /** Drop a field from the in-progress edit map. A field the SEED held and
   *  the editor no longer does is a removal in Save's delta (task 1359), so it
   *  is DELETED on Save — not silently retained as `field = {}` (BIB-F5-04,
   *  "I cleared the field but it came back"). */
  const removeEditBibField = (field: string) => {
    setEditBibFields((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleCopyKey = () => {
    void copy(entry.key);
  };

  const handleDragStart = useCallback(
    (e: React.DragEvent) => startBibEntryDrag(e, entry, bibEntries),
    [entry, bibEntries],
  );

  const hasOccCounter = occurrenceInfo && occurrenceInfo.total > 1;
  // The jump-to-citation chevron is always rendered (when the entry is cited)
  // so its hover/selected opacity states can fade in/out without layout shift.
  const showJumpTarget = !!onJump;

  // Header: author · year · title (single line, truncates).
  const headerText = [author, year, title].filter(Boolean).join(" · ");

  // A pod's open content, shared by the card's disclosures and by the
  // `section` mode (the tool gutter's compact bibliography view opens one
  // part at a time: Edit entry, Note, Check with Claude).
  const fieldsInner = (
          <div className="mt-1.5 space-y-1.5">
            {writes?.requestReview && (
              <ReviewRequestStrip
                type="fields"
                status={fieldsReviewStatus}
                sentNote={getReviewNotes?.(entry.key, "fields")}
                composer={reviewComposer}
              />
            )}
            <div className={PANEL.subpod}>
              {editingBib ? (
                <div
                  className="space-y-1"
                  data-bib-entry-editor=""
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={onEditBibKeyDown}
                >
                  {showBibWarning && (
                    <div className={`${AMBER_ATTENTION_CALLOUT} mb-1`}>
                      Warning: editing will modify the .bib file. Changing the
                      key also rewrites every <code>\cite</code> of it in the
                      document, and moves this entry&rsquo;s annotation and
                      review requests with it.
                    </div>
                  )}
                  {/* Editable @type and key */}
                  <div className="flex gap-1 items-start">
                    <span className="card-mono text-ink-muted w-16 flex-shrink-0 text-right text-xs">@type:</span>
                    <Input value={editBibType} density="dense" aria-label="Entry type"
                      onChange={(e) => setEditBibType(e.target.value)}
                      className="flex-1 card-mono px-1 py-0.5 text-xs" />
                  </div>
                  <div className="flex gap-1 items-start">
                    <span className="card-mono text-ink-muted w-16 flex-shrink-0 text-right text-xs">key:</span>
                    <Input value={editBibKey} density="dense" aria-label="Cite key"
                      onChange={(e) => setEditBibKey(e.target.value)}
                      className="flex-1 card-mono px-1 py-0.5 text-xs" />
                  </div>
                  {Object.entries(editBibFields).map(([field, val]) => (
                    <div key={field} className="flex gap-1 items-start">
                      <span className="card-mono text-ink-muted w-16 flex-shrink-0 text-right text-xs">{field}:</span>
                      <Input value={val} density="dense" aria-label={`Field ${field}`}
                        onChange={(e) => setEditBibFields((prev) => ({ ...prev, [field]: e.target.value }))}
                        className="flex-1 card-mono px-1 py-0.5 text-xs" />
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); removeEditBibField(field); }}
                        /* The X is muted until you reach for it, so the ink is the
                           `-hover` variant: `.iconbtn-*` writes `color` at rest AND
                           hover from an UNLAYERED rule, so the `hover:text-danger`
                           that used to sit here painted nothing (task 509). The
                           dropped `text-ink-muted` / `flex-shrink-0` were the base
                           values restated. */
                        className="iconbtn-xs iconbtn-danger-hover"
                        {...iconHint({ label: `Remove field ${field}`, hint: `Remove ${field}` })}
                      >
                        <CloseIcon size={12} />
                      </button>
                    </div>
                  ))}
                  {!headCheck.ok && (
                    <div className="text-error text-xs px-2 py-1" role="alert">
                      {headCheck.reason}
                    </div>
                  )}
                  {saveBibError && (
                    <div
                      className="text-error text-xs px-2 py-1"
                      role="alert"
                      data-bib-save-error=""
                    >
                      {saveBibError}
                    </div>
                  )}
                  <div className="flex gap-1 mt-1">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={commitEditBib}
                      disabled={!headCheck.ok || savingBib}
                      data-hint={headCheck.ok ? undefined : headCheck.reason}
                    >
                      Save
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={cancelEditBib}
                      disabled={savingBib}
                      data-hint={savingBib ? "Saving… — the write is already on its way" : undefined}
                    >
                      {savingBib ? "Saving…" : "Cancel"}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-0.5 text-xs text-ink-subtle min-w-0">
                  {/* RAW-SOURCE VIEW — deliberately unprojected (task 409,
                      decision 2). This pod is the `.bib` entry's own source,
                      shown field-by-field beside the "Edit entry" button that
                      seeds from exactly these bytes; a projected header above a
                      raw source pod in one card is the same relationship the
                      editor has to the code pane. Projecting here is the one
                      change that would round-trip a rendering into the file. */}
                  {/* @type{key} shown as first line */}
                  <div className="break-words card-mono text-ink-muted mb-0.5">
                    @{entry.type}{"{" + entry.key + "}"}
                  </div>
                  {Object.entries(entry.fields).map(([field, val]) => (
                    <div key={field} className="break-words" style={{ overflowWrap: "anywhere" }}>
                      <span className="card-mono text-ink-muted">{field}:</span>{" "}
                      <span className="text-ink-body">{val}</span>
                    </div>
                  ))}
                  {/* The write surface, or the reason there isn't one
                      (task 692). A preview card's Save addressed this paper's
                      bibliography by citekey: it either matched nothing and
                      vanished, or matched a DIFFERENT record and overwrote it
                      set-all. Saying so beats a button that lies. */}
                  {writes?.save ? (
                    <button type="button" onClick={(e) => { e.stopPropagation(); startEditBib(); }}
                      className="text-xs text-ink-muted hover:text-ink-body underline mt-1 focus-ring">Edit entry</button>
                  ) : (
                    <div className="text-xs text-ink-muted mt-1 italic">
                      {readOnly?.reason ?? BIB_HOST_READ_ONLY_REASON}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
  );
  const notesInner = (
          <div className="mt-1.5 space-y-1.5">
            {writes?.requestReview && (
            <ReviewRequestStrip
              type="notes"
              status={notesReviewStatus}
              sentNote={getReviewNotes?.(entry.key, "notes")}
              composer={reviewComposer}
            />
            )}
            <div className={PANEL.subpodWhite}>
              <AnnotationEditor bibKey={entry.key} content={annotation} onUpdate={writes?.setAnnotation ?? null} />
            </div>
            {!writes?.setAnnotation && (
              <div className="text-xs text-ink-muted italic">{BIB_ANNOTATION_READ_ONLY_REASON}</div>
            )}
          </div>
  );

  // "Edit entry" in the compact view opens straight into the editor — a NEW
  // session when none is open; returning to the section re-shows the one
  // still open (`startEditBib` never re-seeds a live session, task 1661).
  const editOnOpen = section === "fields" && !!writes?.save;
  useEffect(() => {
    if (editOnOpen) startEditBib();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editOnOpen]);
  const reviewInner = writes?.requestReview ? (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-subtle">
        <span>Fields</span>
        <ReviewRequestChip type="fields" status={fieldsReviewStatus} composer={reviewComposer} />
        <span>Note</span>
        <ReviewRequestChip type="notes" status={notesReviewStatus} composer={reviewComposer} />
      </div>
      <ReviewRequestStrip
        type="fields"
        status={fieldsReviewStatus}
        sentNote={getReviewNotes?.(entry.key, "fields")}
        composer={reviewComposer}
      />
      <ReviewRequestStrip
        type="notes"
        status={notesReviewStatus}
        sentNote={getReviewNotes?.(entry.key, "notes")}
        composer={reviewComposer}
      />
    </div>
  ) : (
    <div className="text-xs text-ink-muted italic">{readOnly?.reason ?? BIB_HOST_READ_ONLY_REASON}</div>
  );

  const bodyContent = (
    <>
      {/* Remaining publication details (excludes author/year/title already shown in header) */}
      {(() => {
        // SECURITY (backlog #28): build the publication-details row as JSX
        // nodes, never an HTML string. A `.bib` field may carry markup/script
        // (fetched by find-citation from an external source, or a shared
        // paper's references.bib); routing it through `dangerouslySetInnerHTML`
        // would inject it live. Italic emphasis lives in known-safe <i>
        // wrappers; the raw field text is rendered as a JSX child (React
        // escapes it), so the sink is gone entirely.
        const parts: React.ReactNode[] = [];
        // DISPLAY — every field read through the bib-row door (task 409).
        const f = (name: string) => bibFieldDisplay(entry, name) || "";
        const journal = f("journal"), booktitle = f("booktitle"), editor = f("editor");
        const volume = f("volume"), number = f("number"), pages = f("pages");
        const publisher = f("publisher"), institution = f("institution");
        const school = f("school"), edition = f("edition");
        const doi = f("doi"), url = f("url");
        if (journal) parts.push(<i>{journal}</i>);
        if (booktitle) parts.push(<>In <i>{booktitle}</i></>);
        if (editor) parts.push(`Ed. ${editor}`);
        if (volume) parts.push(number ? `${volume}(${number})` : `vol. ${volume}`);
        if (pages) parts.push(`pp. ${pages}`);
        if (publisher) parts.push(publisher);
        if (institution) parts.push(institution);
        if (school) parts.push(school);
        if (edition) parts.push(`${edition} ed.`);
        if (doi) parts.push(`doi: ${doi}`);
        if (url && !doi) parts.push(url);
        if (parts.length === 0) return null;
        return (
          // BODY CONTENT — the per-panel font picker applies here (the
          // header line above stays in the fixed TITLE dialect).
          <div
            data-panel-kind="bib"
            className="leading-relaxed break-words overflow-hidden"
            style={{ ...bibBodyStyle, overflowWrap: "anywhere" }}
          >
            {parts.map((part, i) => (
              <React.Fragment key={i}>
                {i > 0 ? ". " : null}
                {part}
              </React.Fragment>
            ))}
            {"."}
          </div>
        );
      })()}

      {/* Cite key + copy */}
      <div className="mt-1.5 inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <span className="text-xs card-mono text-ink-muted break-all">{entry.key}</span>
        <button
          type="button"
          onClick={handleCopyKey}
          className="iconbtn-xs iconbtn-meta"
          {...iconHint({ label: "Copy cite key" })}
        >
          {copied ? (
            <CheckIcon />
          ) : (
            <CopyIcon />
          )}
        </button>
      </div>

      {/* ── Pod: BibTeX Fields ──────────────────────────── */}
      <div className="mt-3">
        <div className="flex items-center gap-1.5">
          <PodDisclosure expanded={fieldsOpen} onToggle={() => setFieldsOpen((p) => !p)}
            className="text-xs text-ink-subtle hover:text-ink-body transition-colors">
            BibTeX Fields
          </PodDisclosure>
          {writes?.requestReview && (
          <ReviewRequestChip type="fields" status={fieldsReviewStatus} composer={reviewComposer} />
          )}
        </div>

        {fieldsOpen && fieldsInner}
      </div>

      {/* ── Pod: Annotations ──────────────────────────── */}
      {/* The annotation is THIS paper's note on THIS paper's entry, read and
          written by citekey. On a library-preview card it is neither: it
          would show (and overwrite) the note of whatever local entry happened
          to share the citekey, or silently file one under a key the
          bibliography does not hold. The pod is the write, so it goes with
          the gate (task 692).
          Task 1186: on a host that will not persist `annotations.json` (the
          Library Reader) `writes.setAnnotation` is null — the pod still shows
          an EXISTING annotation, read-only, and is omitted when there is none
          (nothing to read, and nothing it may write). */}
      {writes && (writes.setAnnotation || annotation) && (
      <div className="mt-2">
        <div className="flex items-center gap-1.5">
          <PodDisclosure expanded={annotationOpen} onToggle={() => setAnnotationOpen((p) => !p)}
            className={`text-xs transition-colors ${
              annotation ? AMBER_ATTENTION_INK : "text-ink-subtle hover:text-ink-body"
            }`}>
            Annotations
          </PodDisclosure>
          {writes.requestReview && (
          <ReviewRequestChip type="notes" status={notesReviewStatus} composer={reviewComposer} />
          )}
        </div>

        {annotationOpen && notesInner}
      </div>
      )}
    </>
  );

  const onToggleFromCtx = popped && popKey
    ? (anchor: DOMRect) => popped.toggleAtAnchor(popKey, anchor)
    : undefined;

  const compressed = !isSelected && !isPoppedOut;

  // TITLE dialect — design-system-fixed; the per-panel body-font picker
  // (`bibBodyStyle`) applies to the publication-details body row, never to
  // this title line. Rendered inside the body now (not a bespoke header) so
  // the card reads through the unified card-standard header like every other
  // kind (task 055 — retiring the last hand-rolled panel-card header).
  const titleLine = (
    <div
      className="min-w-0 leading-snug"
      style={{ ...cardTitleStyle(theme), overflowWrap: "anywhere" }}
      data-hint={headerText}
    >
      {author && <span className="font-semibold">{author}</span>}
      {author && year && <span className="text-ink-muted mx-1.5">&middot;</span>}
      {year && <span className="font-semibold">{year}</span>}
      {(author || year) && title && <span className="text-ink-muted mx-1.5">&middot;</span>}
      {title && <span className="italic">{title}</span>}
    </div>
  );

  // Trailing header chrome — the standard narrow slot between the kind label
  // and the jump/X chrome (PanelCard `headerTrailing`). Retires the bespoke
  // absolute top-right cluster. Each control stops propagation so it never
  // trips the header's click-to-select activation; buttons are auto-excluded
  // from the header drag-lift (`INTERACTIVE_CONTROL_SELECTOR`).
  const headerTrailing = (
    <>
      {addAction ? (
        <span
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          draggable={false}
          onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
        >
          {addAction.alreadyAdded ? (
            <span className="text-2xs text-ink-muted">Added</span>
          ) : (
            <button
              data-button-exempt="10px inline card-chrome chip, below Button's sm scale"
              onClick={(e) => { e.stopPropagation(); addAction.onAdd(); }}
              className="focus-ring text-2xs text-positive-ink hover:text-positive-strong hover:bg-positive-soft px-1.5 py-0.5 rounded"
            >
              Add
            </button>
          )}
        </span>
      ) : null}
      {hasOccCounter && (
        <span
          className="inline-flex items-center gap-0.5 text-2xs text-ink-muted"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            data-iconbtn-exempt="inline text glyph sized by its text line, not a box"
            onClick={(e) => { e.stopPropagation(); occurrenceInfo!.onCycle(-1); }}
            className="hover:text-ink-body flex items-center focus-ring"
            {...iconHint({ label: "Previous occurrence" })}
          >
            <StepCaret dir="left" size={9} />
          </button>
          <span className="card-mono tabular-nums">{occurrenceInfo!.current >= 0 ? occurrenceInfo!.current + 1 : "–"}/{occurrenceInfo!.total}</span>
          <button
            data-iconbtn-exempt="inline text glyph sized by its text line, not a box"
            onClick={(e) => { e.stopPropagation(); occurrenceInfo!.onCycle(1); }}
            className="hover:text-ink-body flex items-center focus-ring"
            {...iconHint({ label: "Next occurrence" })}
          >
            <StepCaret dir="right" size={9} />
          </button>
        </span>
      )}
      {writes?.delete && (
        <span
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          draggable={false}
          onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
        >
          <ItemMenu hint="Entry options">
            <MenuActionRow
              id="bib-delete-entry"
              tone="danger"
              label="Delete entry"
              disabledReason={deleteRefusal ?? undefined}
              onSelect={writes.delete}
            />
          </ItemMenu>
        </span>
      )}
      {showJumpTarget && (
        <CardJumpTarget
          selected={isSelected}
          onClick={(e) => onJump?.((e.currentTarget as HTMLElement).closest('[data-card]') as HTMLElement | null)}
          title="Jump to citation"
        />
      )}
    </>
  );

  if (section) {
    return (
      <div className="bib-entry-section" data-bib-section={section} onClick={(e) => e.stopPropagation()}>
        {section === "fields" ? fieldsInner : section === "notes" ? notesInner : reviewInner}
      </div>
    );
  }

  const card = (
    <PanelCard
      data-bib-entry={entry.key}
      data-card-key={popKey}
      theme={theme}
      selected={isSelected}
      isPoppedOut={isPoppedOut}
      cardKey={popKey}
      // Unified card-standard header: [drag] BIBLIOGRAPHY ITEM [trailing] [X].
      // `bib` resolves to "Bibliography" in the registry, so override the label
      // to the "Bibliography item" the card reads as (uppercased by the
      // overline). Bib is `droppable:false`, so no drop button renders.
      kind="bib"
      kindLabelOverride="Bibliography item"
      headerTrailing={headerTrailing}
      // Docked: no pop-out button (header drag-lift is the only path). Popped:
      // PanelCard renders the standard X from this same handler.
      onTogglePopout={onToggleFromCtx}
      // Selection IS the expansion axis here (compressed = !selected), so a
      // header click toggles selection just like a body click.
      onHeaderActivate={onClick}
      // Interacting with a field selects the card — once (already selected →
      // nothing to do), never the toggle `onClick` makes.
      onSelectOnly={onSelect && !isSelected ? onSelect : undefined}
      isCollapsed={compressed}
      extraCardClass={`cursor-pointer${!isCited ? " opacity-60" : ""}`}
      draggable={draggable}
      onDragStart={draggable ? handleDragStart : undefined}
      onClick={onClick}
    >
      {compressed ? (
        <div className="px-3 py-1.5">{titleLine}</div>
      ) : (
        /* Body — keeps the roomier `cardInner` (px-4 py-3) rather than the
           ratified `cardBody` (px-3): the title + library meta + multi-pod
           publication-details / BibTeX-fields / annotations layout reads
           better with the extra breathing room (backlog #28 exemption). */
        <div ref={cardBodyRoomRef} className={`${PANEL.cardInner} ${cardBodyScroll(isPoppedOut)}`}>
          {titleLine}
          {/* Library membership chips + verification / processing-tier status
              row — a standard body meta row under the title (was header layers
              2+3). */}
          {headerMeta ? (
            <div
              className="mt-2 flex flex-col gap-1"
              onClick={(e) => e.stopPropagation()}
              draggable={false}
              onDragStart={(e) => { e.stopPropagation(); e.preventDefault(); }}
            >
              {headerMeta}
            </div>
          ) : null}
          <div className="mt-2">{bodyContent}</div>
        </div>
      )}
    </PanelCard>
  );
  return card;
}
