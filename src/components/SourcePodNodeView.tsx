"use client";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { SourcePodCodeMirror } from "./source-pod-code-mirror";
import ConfirmDialog from "./ConfirmDialog";
import { useFieldDraft } from "./field-draft";
import { describedHint, iconHint } from "@/components/Hint";
import { foldChevronAttrs, FOLD_CHEVRON_CLASS } from "@/lib/fold-chevron";
import { FoldChevronGlyph } from "@/components/icons/FoldChevronGlyph";
import type { SourcePodDerive } from "./source-pod-derive";
import { chromeOnly } from "@/lib/view-only-chrome";
import {
  commitLiveValue,
  useFieldEditSession,
} from "@/lib/field-edit-session";
import { useMainEditable } from "@/components/editor-layout/contexts/use-main-editable";
import type { Node as PMNode } from "@tiptap/pm/model";
import { TEXT_OBJECT_REGISTRY, kindNoun } from "@/text-objects/text-object-registry";
import type { ConfirmDescriptor, TextObjectKind } from "@/text-objects/types";
import { writeSourcePodAttrs } from "@/lib/tiptap/source-pod-write";
import { useIsFloatPopped } from "@/hooks/usePoppedCards";
import { WriteRefusedBanner } from "@/floats/float-status-strip";
import { useSourcePodWriteVoice } from "./use-source-pod-write-voice";
import { isCommitEnter, isCancelEscape } from "@/lib/key-intent";
import { parTitleAffordance } from "@/lib/par-title-affordance";
import {
  sourcePodPreview,
  SOURCE_POD_PREVIEW_CLASSES,
} from "@/lib/tiptap/source-pod-static";

/**
 * THE source pod — one implementation of the "raw bytes in a framed, foldable,
 * titleable pod" chrome, worn by every block whose MODEL IS ITS BYTES.
 *
 * Two wearers today: `texBlock` (raw LaTeX between `%!vtex:` sentinels) and
 * `forestBlock` (a whole `\begin{forest}…\end{forest}` env). They differ in a
 * handful of STRINGS and in which attr holds the source — everything else (the
 * `+T` title affordance, the fold chevron, the collapsed preview, the row-wide
 * hover sensor, the delete confirm, the CodeMirror configuration, the
 * card-context static preview) is identical, and was identical by COPY until
 * the second wearer arrived (task 383).
 *
 * The CSS is the matching half: the pod-internal classes are `.source-pod*`
 * (neutral), and only the HOST class names a node — see the "source-pod chrome"
 * block in globals.css, whose wrapper rules take `:is(.tex-block, .forest-block)`.
 */
/** The kinds that wear the source pod. */
export type SourcePodKind = Extract<TextObjectKind, "texBlock" | "forestBlock">;

/** The pod's title-field placeholder — shared by the in-place pod and its
 *  popped float, so the released popout does not re-spell it. */
export const SOURCE_POD_TITLE_PLACEHOLDER = "Block title…";

/**
 * The delete confirm for a pod's own trash button — THE descriptor the grab
 * handle shows for the same block (`resolveDestructiveConfirm` → the row's
 * `confirmDestructive`). An atom block has no inline content, so its context
 * is its own node range with no anchors or atoms inside.
 */
export function sourcePodDeleteConfirm(
  kind: SourcePodKind,
  at: { doc: PMNode; uuid: string; pos: number; nodeSize: number } | null,
): ConfirmDescriptor {
  const descriptor = at
    ? TEXT_OBJECT_REGISTRY[kind].confirmDestructive?.(at.doc, at.uuid, "delete", {
        outerRange: { from: at.pos, to: at.pos + at.nodeSize },
        hasAnchorsOrAtoms: false,
      })
    : null;
  // An atom block always warns (`descriptorForAtomBlock` never returns null);
  // the fallback only keeps an editor-less stand-in mount from rendering a
  // nameless dialog.
  const noun = kindNoun(kind);
  return descriptor ?? {
    title: `Delete this ${noun}?`,
    message: `Delete this ${noun}.`,
    confirmLabel: `Delete ${noun}`,
  };
}

export interface SourcePodConfig {
  /**
   * The text-object kind this pod wears. Its NAME is not a config field: the
   * hints, the badge and the delete confirm read the registry row
   * (`kindNoun(kind)`, `confirmDestructive`) — the same row the float header
   * and the grab handle read — so one block has one name and one delete has
   * one dialog, whichever control the user reached for (task 1694).
   */
  kind: SourcePodKind;
  /** Host class on the NodeViewWrapper — names the NODE, not the pod. */
  hostClass: string;
  /** Which attr holds the verbatim source this pod reads and writes. */
  sourceAttr: string;
  /** Corner chip inside the pod's top-right. */
  chipLabel: string;
  /** Placeholder shown by the card-context preview for an empty source. */
  emptyLabel: string;
  /**
   * Optional derived VIEW over the source (task 384). A kind that can render
   * its bytes contributes this; the pod then shows the derived preview by
   * default and the code surface on demand, with the derivation's `banner`
   * (a refusal badge) above the body in BOTH modes.
   *
   * MUST be module-scope stable — the pod memoizes on `(derive, source)`, so a
   * closure minted per render re-derives (and, for a tree, re-measures and
   * re-lays-out) on every unrelated re-render of the block.
   */
  derive?: SourcePodDerive;
}


/**
 * The pod's top-right corner: the kind chip (which names the BYTES — the
 * STYLE_GUIDE rule that tells a reader which language the pod is holding) and,
 * for a kind that can render its bytes, the mode toggle beside it.
 *
 * The toggle is a SEPARATE control rather than a click on the chip because the
 * chip's job is to be read, not pressed: overloading it would make the one
 * piece of chrome that answers "what is this?" also answer "what happens if I
 * click?", and a pod with no preview has no second answer to give.
 */
function PodCorner({
  chipLabel,
  kindLabel,
  hasPreview,
  showingSource,
  onToggle,
}: {
  chipLabel: string;
  kindLabel: string;
  hasPreview: boolean;
  showingSource: boolean;
  onToggle: () => void;
}) {
  return (
    <div className={chromeOnly("source-pod-corner")} contentEditable={false}>
      {hasPreview && (
        <button
          data-iconbtn-exempt="geometry + states owned by its own node-view stylesheet class"
          type="button"
          className="source-pod-mode-toggle focus-ring"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggle();
          }}
          // ONE stable name for the mode + `aria-pressed` for its state; only
          // the tooltip flips (STYLE_GUIDE "Naming a toggle").
          aria-pressed={showingSource}
          {...iconHint({
            label: `Edit ${kindLabel} source`,
            hint: showingSource ? `Show ${kindLabel}` : `Edit ${kindLabel} source`,
          })}
        >
          {showingSource ? (
            /* Back to the rendered view — a two-level tree glyph. */
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
              <path d="M6 2v2M6 4L3 6.5M6 4l3 2.5" />
              <circle cx="6" cy="1.8" r="1" />
              <circle cx="3" cy="8" r="1" />
              <circle cx="9" cy="8" r="1" />
            </svg>
          ) : (
            /* To the source — the `</>` glyph. */
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4.5 3L2 6l2.5 3M7.5 3L10 6l-2.5 3" />
            </svg>
          )}
        </button>
      )}
      <span className="source-pod-chip">{chipLabel}</span>
    </div>
  );
}

export default function SourcePodNodeView({
  node,
  updateAttributes,
  deleteNode,
  getPos,
  editor,
  config,
  cardContext,
}: Pick<NodeViewProps, "node" | "updateAttributes" | "deleteNode"> & {
  /**
   * The node's position getter — with `editor`, what routes every attr write
   * through the ONE source-pod write door (`writeSourcePodAttrs`, task 1533)
   * as per-attr `AttrStep`s. Optional for a bare unit mount, which falls back
   * to `updateAttributes`.
   */
  getPos?: NodeViewProps["getPos"];
  /**
   * The editor this pod is mounted in — the ONE thing a wearer has to hand
   * over for the read-only gate below (task 728). Optional so a bare unit
   * mount (no PM around it) degrades to "editable", which is what
   * `useMainEditable` answers for a missing editor anyway.
   *
   * Read from the node's OWN editor rather than from the EditorRef context:
   * N panes are mounted at once under multi-doc keep-alive, so "the current
   * doc" is not a module-level fact and the pod's authority on its own
   * document is the view it lives in.
   */
  editor?: NodeViewProps["editor"] | null;
  config: SourcePodConfig;
  cardContext: boolean;
}) {
  const source = (node.attrs[config.sourceAttr] as string) || "";
  const title = (node.attrs.parTitle as string | null) || null;
  /**
   * Whether this block's popout float is open — the `.is-popped` chrome that
   * dims the docked pod and takes it out of the pointer path, so the float and
   * its docked twin are never both live over one `source` attr.
   *
   * Resolved HERE, by the shared pod, from the node's own `(kind, uuid)` —
   * not supplied by each wearer's NodeView (task 730). It used to be a
   * `SourcePodConfig` field fed by a predicate ref that named `texBlock` at
   * every hop from `EditorPane` down, so `forestBlock` — same pod, same CSS
   * rule, same two-writers hazard — silently had no answer. A pod that asks the
   * float store itself cannot leave a wearer out: the next pod-bearing kind
   * inherits the dimming by construction.
   */
  //
  // `node.type?.name`: a bare unit mount hands this component an attrs-only
  // stand-in with no schema behind it, and "no kind" is answerable — nothing
  // is popped — rather than a crash.
  const isPopped = useIsFloatPopped(
    node.type?.name ?? null,
    (node.attrs.uuid as string | null) || null,
  );
  const collapsed = node.attrs.collapsed === true;
  // The open delete confirm — THE registry descriptor for this block (task
  // 1694), resolved at click time against the live doc; null when closed.
  const [deleteConfirm, setDeleteConfirm] = useState<ConfirmDescriptor | null>(null);
  // The kind's in-sentence name, read from its registry row — never a
  // per-config spelling that can drift from the float header and grab handle.
  const kindLabel = kindNoun(config.kind);
  // The pod's mode. A kind with a derived preview opens SHOWING it; a kind
  // without one (texBlock) has nothing to show but source, and `sourceMode`
  // below folds that in so there is no second branch to keep in step.
  const [showSource, setShowSource] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  /**
   * THE pod's editability — resolved ONCE here, for every wearer (task 728).
   *
   * `view.editable` is pinned `true` always (Editor.tsx); read-only /
   * partner-claimed is enforced downstream by `readOnlyEnforcer`'s
   * `filterTransaction`, which drops any `docChanged` transaction without the
   * `ignoreReadOnly` meta — and EVERY write this pod makes is a
   * attr write on the main doc (`writeSourcePodAttrs`), so every one of them is
   * dropped. Ungated, the pod therefore accepted a whole tikz picture or
   * forest tree, showed it as if saved, and lost it at the next re-render.
   *
   * So the pod reads the declarative signal the main editor publishes,
   * `data-editable` — the same gate the sibling embedded editors take
   * (`ExampleCard`, `example-block-body`, `example-item-body`) and the same
   * one `FigureBlockNodeView` takes positionally. It drives ALL of it: the
   * CodeMirror surface, the title field's edit session, the fold chevron and
   * the delete confirm — so a third wearer inherits the gate instead of
   * re-deriving it, and no affordance is left running a dialog that resolves
   * to a no-op. The CSS half is the `.source-pod` arm of the
   * `.ProseMirror[data-editable="false"]` block in globals.css.
   */
  const editable = useMainEditable(editor ?? null);

  /**
   * THE refusal voice, shared with the float twin (task 1824). The render-time
   * `editable` above can still read `true` when the pen has already passed —
   * the gate shuts between a keystroke and the re-render — so the enforcer
   * drops the write and the door returns `"refused"`. Discarded, that left
   * CodeMirror showing typed bytes the document never received (the node's
   * attr never changed, so `value={source}` never changed either). Every write
   * below is answered here instead: banner, and a CodeMirror remount onto
   * main's bytes for a refused code write. `editingTitle` is the hook's, so a
   * shut gate ends the title's edit mode identically in both twins.
   */
  const {
    writeRefusal,
    podEpoch,
    answer,
    refuse,
    converge,
    editingTitle,
    setEditingTitle,
  } = useSourcePodWriteVoice(editable);

  /**
   * Every in-place attr write — code, title, fold — through the ONE source-pod
   * door (task 1533): per-attr `AttrStep`s, so a main undo of one attr never
   * restores a whole-node snapshot over the others (or over code a float typed
   * since). `node` is read at call time from the live doc, not this render's
   * prop, so the door's equality bail sees what main actually holds.
   */
  //
  // Every ending is an OUTCOME (task 1824, the in-place half of task 1700): a
  // shut gate is a refusal without dispatching, and the door's own result is
  // answered by the shared voice — never discarded.
  const writeAttrs = useCallback(
    (attrs: Record<string, unknown>) => {
      answer(
        () => {
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (!editor || typeof pos !== "number") {
            // A bare unit mount (no positioned NodeView): the stand-in's own
            // writer, with nothing to measure.
            updateAttributes(attrs);
            return "landed";
          }
          const live = editor.state.doc.nodeAt(pos);
          if (!live) return "unchanged";
          return writeSourcePodAttrs(editor.view, pos, live, attrs, { kind: "in-place" });
        },
        { code: config.sourceAttr in attrs },
      );
    },
    [answer, editor, getPos, updateAttributes, config.sourceAttr],
  );

  // CONVERGENCE: the pod re-reads main on every render (its fields ARE the
  // node's attrs), so a change of either attr — a partner edit, an Undo, a
  // landed write — means main and the pod agree again, and a banner about a
  // refused edit no longer describes anything. A refused write changes
  // neither, which is why the banner survives it.
  useEffect(() => {
    converge();
  }, [source, title, converge]);

  // ONE derivation per (kind, source) — the tree and its badge are two halves
  // of a single verdict and must never come from two parses (pod-config.tsx).
  // Bound to a local first: React Compiler infers the dep as `config` when the
  // memo reads a PROPERTY of it, refuses to preserve the memoization, and skips
  // optimizing the whole component — so the local is what keeps the key on the
  // stable function rather than on the config object.
  const derive = config.derive;
  const derived = useMemo(
    // Skipped in card context: that branch returns a static `<pre>` of the
    // source and never reads the derivation, so parsing for it would be work
    // on every collapsed card of every panel (the card-tier population).
    () => (!cardContext && derive ? derive(source) : null),
    [cardContext, derive, source],
  );
  const preview = derived?.preview ?? null;
  const banner = derived?.banner ?? null;
  // A refused source has no preview, so the pod pins itself to the code
  // surface: the badge names a construct, and the bytes it names are right
  // there under it.
  const sourceMode = preview === null || showSource;

  // The title INPUT is mounted only where its commit could land — so the
  // read-only flip takes the field out of edit mode in the same breath as it
  // takes away the `+T` that opens it.
  const titleAffordance = parTitleAffordance({ title, editable, collapsed });
  const titleEditing = editingTitle && titleAffordance.live;

  const setSource = useCallback(
    (val: string) => {
      // A read-only pod does not dispatch: `writeAttrs` answers a shut gate as
      // a refusal (banner + CodeMirror back on main's bytes), never silently.
      if (val !== source) writeAttrs({ [config.sourceAttr]: val });
    },
    [source, writeAttrs, config.sourceAttr],
  );

  const setTitle = useCallback(
    (next: string | null) => {
      const trimmed = next && next.trim() ? next.trim() : null;
      // Equality-bail, like `setSource` above: a commit of an unchanged title
      // must not dispatch a transaction (an undo step and an autosave arm for
      // an edit that changed nothing).
      if (trimmed === title) return;
      writeAttrs({ parTitle: trimmed });
    },
    [title, writeAttrs],
  );

  const toggleCollapsed = useCallback(() => {
    // `collapsed` is a node ATTR, so folding is a doc change like any other
    // and is dropped read-only. The chevron and the collapsed preview hide
    // themselves below rather than offer a fold that silently fails.
    writeAttrs({ collapsed: !collapsed });
  }, [collapsed, writeAttrs]);

  // Auto-focus + select on enter-edit-mode.
  useEffect(() => {
    if (editingTitle && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingTitle]);

  // The title's edit session. Pre-529 both halves of this were wrong and in the
  // same way: the CANCEL was recorded where the COMMIT could not read it.
  //
  //   onBlur={() => { setTimeout(() => { if (editingTitle) commitTitle(); }, 100); }}
  //
  // That `if (editingTitle)` was the author's own attempt at this very law —
  // "Escape ended the edit, so don't commit" — implemented with a value read
  // from the render closure in which the input still existed. It is therefore
  // permanently `true` and dead, in the timeout AND again inside `commitTitle`.
  // Two failures fell out: the fold chevron `preventDefault`s its mousedown so
  // the input never blurs at all and the edit was silently DISCARDED; and where
  // a blur did land, the deferred commit woke at +100 ms with the input already
  // unmounted, computed `inputRef.current?.value ?? ""` and wrote that empty
  // string over an EXISTING title. `@/lib/field-edit-session`.
  const session = useFieldEditSession();

  // The DOM node is this field's draft, and `defaultValue` seeds it when the
  // session OPENS — after which `title` can still move under it (an undo, a
  // re-parse, a second window writing the same attr). Reconciling while the
  // draft is clean is what stops the box showing a title the document no
  // longer has, and stops the next blur writing it back: `setTitle`'s own
  // equality bail compares the LIVE attr, so a stale draft is not an unchanged
  // value and DOES dispatch. (task 532; the guard half `setTitle` already had.)
  const titleDraft = useFieldDraft<string>({
    source: title ?? "",
    readDraft: () => inputRef.current?.value,
    writeDraft: (next) => {
      const el = inputRef.current;
      if (el) el.value = next;
    },
  });

  /** Commit the title from a LIVE element, or refuse. Never `?? ""` — for this
   *  field the empty string is a DELETE (`setTitle` maps it to `parTitle: null`),
   *  so a commit that cannot read its value must not run at all.
   *
   *  NORMALIZE BEFORE YOU COMMIT: the draft's guard compares what is about to
   *  be stored against the live attr, so a draft of `"A "` must arrive as `"A"`
   *  or it reads as a change that `setTitle` then bails on anyway. */
  const commitTitleFrom = useCallback(
    (el: HTMLInputElement | null) =>
      commitLiveValue(el, (val) => {
        setEditingTitle(false);
        titleDraft.commit(val.trim(), setTitle);
      }),
    [setTitle, titleDraft, setEditingTitle],
  );

  // A pod can be collapsed while its title is being edited — by the chevron
  // below, and also from outside (an undo of a collapse toggle, a re-parse).
  // The input renders only under `editingTitle && !collapsed`, so leaving the
  // flag set means re-expanding drops the user straight back into edit mode on
  // a pod they never asked to edit. Clearing it here makes that true by
  // construction, whichever path did the collapsing.
  //
  // (A mid-session read-only flip — a collab pen handoff — is ended by the
  // shared voice, `useSourcePodWriteVoice`, in both twins.)
  useEffect(() => {
    if (collapsed) setEditingTitle(false);
  }, [collapsed, setEditingTitle]);

  // Card-context preview: rendered inside a RichTextField (archive card, note,
  // …) or a HeadingFloat. Show a compact static `<pre>` instead of the full pod
  // with CodeMirror. The schema still recognizes the node, so JSON round-trips
  // and restoring the snippet brings the full pod back in the main editor.
  if (cardContext) {
    // ONE preview, two renderers (task 1171): the model and the classes are
    // the ones the node's `renderHTML` emits for the T1 static tier and the
    // clipboard, so a collapsed card paints the same title + body/label at
    // either tier. The look lives in globals.css, not here.
    const preview = sourcePodPreview(source, title, config.emptyLabel);
    const c = SOURCE_POD_PREVIEW_CLASSES;
    return (
      <NodeViewWrapper className={c.wrapper}>
        {preview.title && <div className={c.title}>{preview.title}</div>}
        <pre contentEditable={false} className={c.source}>
          {preview.body.kind === "source" ? (
            preview.body.text
          ) : (
            <span className={c.empty}>{preview.body.label}</span>
          )}
        </pre>
      </NodeViewWrapper>
    );
  }

  const previewLines = collapsed
    ? source.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(0, 2)
    : [];

  return (
    <NodeViewWrapper
      ref={wrapperRef as React.Ref<HTMLDivElement>}
      // has-par-title replaces the CSS-side `:not(:has(.par-title-text))`
      // (style-invalidation cost — perf Wave 0, plan P5.1). Stamped exactly
      // when the .par-title-text span renders (title present and not
      // currently replaced by the edit input), so the annotation-overlay
      // rule fires for byte-identical states.
      className={`${config.hostClass} group relative${isPopped ? " is-popped" : ""}${title && !titleEditing ? " has-par-title" : ""}`}
    >
      {/* +T title affordance — hidden when collapsed and there's no title, and
          read-only when the doc is: an untitled pod then shows nothing at all
          (the `+T` writes `parTitle`, which is refused), while a titled one
          still shows its title as plain text. One predicate with the popped
          float, `parTitleAffordance` (task 1345). */}
      {titleAffordance.show && (
        <div
          className="par-title-annotation"
          contentEditable={false}
          style={{ display: title || (!collapsed && !editingTitle) ? undefined : "block" }}
        >
          {titleEditing ? (
            <input
              ref={inputRef}
              type="text"
              className={chromeOnly("par-title-input")}
              defaultValue={title ?? ""}
              placeholder={SOURCE_POD_TITLE_PLACEHOLDER}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (isCommitEnter(e)) {
                  e.preventDefault();
                  const el = e.currentTarget;
                  session.commitAndBlur(el, () => commitTitleFrom(el));
                } else if (isCancelEscape(e)) {
                  e.preventDefault();
                  session.cancel(e.currentTarget, () => {
                    titleDraft.revert();
                    setEditingTitle(false);
                  });
                }
              }}
              // Read the value SYNCHRONOUSLY, off the event's own element,
              // while it is provably alive. The retired 100 ms deferral bought
              // nothing but the window in which the element could vanish.
              onBlur={(e) => {
                const el = e.currentTarget;
                session.commit(() => commitTitleFrom(el));
              }}
            />
          ) : title ? (
            <>
              <span
                className="par-title-text"
                onClick={(e) => {
                  if (!titleAffordance.live) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setEditingTitle(true);
                }}
              >
                {title}
              </span>
              {titleAffordance.canClear && (
                <button
                  data-iconbtn-exempt="geometry + states owned by its own node-view stylesheet class"
                  type="button"
                  className={chromeOnly("par-title-delete focus-ring")}
                  {...iconHint({ label: "Remove title" })}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setTitle(null);
                  }}
                >
                  ×
                </button>
              )}
            </>
          ) : (
            <span
              className={chromeOnly("par-title-add")}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setEditingTitle(true);
              }}
            >
              +T
            </span>
          )}
        </div>
      )}

      <div
        className={`source-pod${preview !== null ? " has-derived" : ""}`}
        data-glyph-anchor=""
      >
        {/* Row-wide hover sensor — invisible, extends horizontally
            beyond the pod so the host's :hover (and thus the grab
            handle reveal) fires anywhere in the pod's Y-band. */}
        <div className={chromeOnly("source-pod-row-sensor")} aria-hidden contentEditable={false} />

        {/* Fold chevron — anchored to the pod's top via .source-pod's
            position:relative, so it lines up with the blue outline. Absent
            read-only: `collapsed` is a node attr, so the fold is a refused
            write, and a chevron that does nothing is the UX trap task 728
            exists to close (the same call `.figure-chrome` already makes). */}
        {editable && (
        <button
          data-iconbtn-exempt="geometry + states owned by its own node-view stylesheet class"
          type="button"
          className={chromeOnly(`source-pod-fold-chevron ${FOLD_CHEVRON_CLASS}${collapsed ? " is-folded" : ""} focus-ring`)}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleCollapsed();
          }}
          // This `preventDefault` keeps the ProseMirror selection still, and it
          // also means a focused title input never blurs — so pre-529 clicking
          // the chevron mid-edit unmounted the input and DISCARDED everything
          // typed, with nothing to notice. Commit here instead, at mousedown,
          // while the input is still mounted and its value still readable.
          // Clicking away from a field commits it everywhere else in this pod;
          // the chevron is not an exception, it was just unreachable.
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (editingTitle) commitTitleFrom(inputRef.current);
          }}
          {...foldChevronAttrs(collapsed, kindLabel)}
          contentEditable={false}
        >
          <FoldChevronGlyph />
        </button>
        )}

        {/* The 6-dot grab handle lives in the editor-mounted
            TextObjectGrabHandle (src/text-objects/TextObjectGrabHandle.tsx).
            This NodeView only emits `.is-popped` chrome when the
            corresponding popout is open. */}

      {/* Derived chrome — a refusal badge. Shown in EVERY mode, collapsed
          included: a badge nobody can see is not a loud refusal. The wrapper is
          the pod's, not the kind's: `.source-pod-row-sensor` is an absolutely
          positioned FIRST child that hit-tests above any in-flow sibling, which
          is why the preview and the editor beside this both carry an explicit
          `position: relative`. Owning the slot's stacking here means the next
          contributor inherits it instead of re-discovering the trap. */}
      {banner && <div className="source-pod-banner">{banner}</div>}
      {/* The refused-write voice — the SAME banner the float twin renders
          through `FloatBodyFrame` (task 1824). */}
      <WriteRefusedBanner message={writeRefusal} />

      {collapsed ? (
        <>
        {/* PAPER body of a collapsed pod (task 408, decision 2). Rendered
            UNCONDITIONALLY and hidden by the `.print-only` idiom, so the pod
            carries no React dependency on print state — which is the whole
            requirement: `html[data-printing]` is a stamp (src/lib/print.ts,
            made by both print doors since task 608), and a posture the law
            mandates may not depend on every door remembering it. Its screen
            twin `.source-pod-preview` below is the one dropped in print media.

            The SOURCE, not the derived picture: a tree mounted while the pod is
            collapsed measures 0x0 and lays out from canvas ESTIMATES, whose
            ResizeObserver recovery cannot land inside a synchronous print
            snapshot. See the matching rules in globals.css. */}
        <pre
          className="print-only source-pod-print-source"
          contentEditable={false}
          aria-hidden="true"
        >
          {source}
        </pre>
        {/* Compact preview: title (rendered above) + first 2 lines + … */}
        <div
          // The collapsed pod's SCREEN body. On paper the pod prints its whole
          // source instead (the `.print-only` twin above, task 408), so this is
          // chrome-only there — the affordance ("there is more here"), not the
          // bytes (task 535 folded the by-name print rule onto the marker).
          className={chromeOnly("source-pod-preview")}
          contentEditable={false}
          onClick={(e) => {
            if (!editable) return;
            e.preventDefault();
            e.stopPropagation();
            toggleCollapsed();
          }}
          {...describedHint(editable ? "Click to expand" : null)}
        >
          {previewLines.length > 0 ? (
            previewLines.map((line, i) => (
              <div key={i} className="source-pod-preview-line">{line}</div>
            ))
          ) : (
            <div className="source-pod-preview-line source-pod-preview-empty">{config.emptyLabel}</div>
          )}
          <div className="source-pod-preview-more">…</div>
        </div>
        </>
      ) : sourceMode ? (
        <div contentEditable={false} className="source-pod-editor relative">
          {/* THE pod's CodeMirror mount, shared with the float twin
              (source-pod-code-mirror.tsx). The extension set, the theme and
              the `basicSetup` live at module scope there and the change
              handler is made identity-stable there, because every one of
              those is a key of `@uiw`'s reconfigure effect — an inline
              literal here cost a full CodeMirror reconfigure, and a fresh
              never-pruned theme stylesheet, on EVERY keystroke (task 729). */}
          <SourcePodCodeMirror
            // Remounted onto main's bytes on a refused code write (task 1824).
            key={podEpoch}
            value={source}
            onChange={setSource}
            // The gate's visible half: read-only the surface still SELECTS
            // (a reader can copy the LaTeX out) but takes no caret and no
            // keystroke, so nothing can be typed that the enforcer will drop.
            editable={editable}
          />
          <PodCorner
            chipLabel={config.chipLabel}
            kindLabel={kindLabel}
            hasPreview={preview !== null}
            showingSource
            onToggle={() => setShowSource(false)}
          />
        </div>
      ) : (
        /* The DERIVED body — a rendered view of the same bytes. Clicking it is
           the natural path back to the source, which is where an edit happens;
           the corner toggle is the discoverable one. */
        <div
          contentEditable={false}
          className="source-pod-derived"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setShowSource(true);
          }}
          {...describedHint(`Click to edit ${kindLabel} source`)}
        >
          {/* The tree scrolls INSIDE this; the corner does not. An absolutely
              positioned child of a scroll container is positioned against its
              CONTENT, so a corner inside the scroller slides out of reach the
              moment a tree is wider than the pod — the one control that gets to
              the source, unreachable exactly on the trees that need it most. */}
          <div className="source-pod-derived-scroll">{preview}</div>
          <PodCorner
            chipLabel={config.chipLabel}
            kindLabel={kindLabel}
            hasPreview
            showingSource={false}
            onToggle={() => setShowSource(true)}
          />
        </div>
      )}
      {/* Delete — absent read-only rather than opening a confirm dialog whose
          "Delete" resolves to nothing. */}
      {!collapsed && editable && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const pos = typeof getPos === "function" ? getPos() : undefined;
            const uuid = (node.attrs.uuid as string | null) || null;
            setDeleteConfirm(
              sourcePodDeleteConfirm(
                config.kind,
                editor && typeof pos === "number" && uuid
                  ? { doc: editor.state.doc, uuid, pos, nodeSize: node.nodeSize }
                  : null,
              ),
            );
          }}
          onMouseDown={(e) => e.stopPropagation()}
          draggable={false}
          onDragStart={(e) => {
            e.stopPropagation();
            e.preventDefault();
          }}
          {...iconHint({ label: `Delete ${kindLabel}` })}
          className={chromeOnly("source-pod-delete iconbtn-sm iconbtn-danger-hover absolute bottom-1.5 right-1.5 opacity-0 group-hover:opacity-60 hover:!opacity-100 focus:opacity-100")}
          contentEditable={false}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            <path d="M10 11v6" />
            <path d="M14 11v6" />
            <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
          </svg>
        </button>
      )}
      </div>
      <ConfirmDialog
        open={deleteConfirm !== null}
        title={deleteConfirm?.title ?? ""}
        message={deleteConfirm?.message ?? ""}
        confirmLabel={deleteConfirm?.confirmLabel ?? "Delete"}
        tone="danger"
        // A confirm about ONE block opens beside it (task 1609; STYLE_GUIDE:
        // a confirm about one object anchors to it).
        anchorRef={wrapperRef}
        // Re-gated at CONFIRM time (task 1824): the dialog opened while the
        // pod was editable can outlive the gate, and the enforcer drops the
        // delete without a word. A shut gate, or a delete main did not take,
        // is answered by the shared voice.
        onConfirm={() => {
          setDeleteConfirm(null);
          if (!editable) {
            refuse();
            return;
          }
          const before = editor?.state?.doc;
          deleteNode();
          if (before && editor?.state?.doc === before) refuse();
        }}
        onCancel={() => setDeleteConfirm(null)}
      />
    </NodeViewWrapper>
  );
}
