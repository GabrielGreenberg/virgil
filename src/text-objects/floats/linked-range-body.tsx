"use client";

/**
 * LinkedRange float body — TipTap embed rendering the text covered by a
 * `linkedAnchor` mark with a given `anchorId`. Edits in the float
 * round-trip into the same range in the main doc.
 *
 * Schema (FCU mandate — this was the LAST float not on the shared factory):
 * the embed is built by `buildEditorExtensions({ surface: "float", … })`, the
 * SAME stack every other prose float uses, so a selection spanning lists /
 * display math / figures / examples / colored text renders faithfully. The
 * pre-FCU hand-rolled StarterKit subset OMITTED those node types, so any
 * unsupported node in the seed was silently dropped (TipTap's
 * `errorOnInvalidContent: false`) and a rich range popped out BLANK.
 * `surface: "float"` omits the doc-wide numberers + folding so a popped range
 * never renumbers; the bidirectional sync below is unchanged — the factory
 * only WIDENS the schema.
 *
 * Header label: a plain selection grab rides a `kind: "transient"`
 * `linkedAnchor` (L3f-1), so its float reads "Text selection", not the static
 * "Linked range". Both the released-float header (`setHeaderLabel` below) and
 * the lift-overlay's popout-mode header (`TextObjectGrabHandle`) resolve it
 * through the ONE `linkedRange.computeLabel` in the registry — a real
 * annotation's range (note/highlight/cut/revision) returns null and falls
 * back to "Linked range", untouched.
 *
 * Replaces the deleted session-only `SelectionFloat` + `selection-floats.ts`
 * registry. The source range is read from the live `linkedAnchor` mark
 * each time, so reload and undo cleanly recover.
 *
 * Range resolution: `resolveLinkedAnchorRange` (bounded by the DocStructure
 * snapshot, task 926) finds the text
 * nodes carrying `linkedAnchor` with the matching `anchorId` and
 * returns `[firstMarkedStart, lastMarkedEnd)`. The range may span
 * multiple paragraphs.
 *
 * Paste policy: `LinkedAnchorGuard.transformPasted`
 * (src/lib/tiptap/linked-anchor.ts:134) strips `linkedAnchor` marks on
 * paste. AnchorIds mint exactly once at hydration; copies do not
 * propagate identity. Copying from this body and pasting elsewhere
 * drops the mark cleanly.
 */

import { scrollWithinOwnBox } from "@/lib/tiptap/contained-scroll";
import { useMainLabelRenameConfirm } from "@/hooks/useMainLabelRenameConfirm";
import {
  type RefObject,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useEditor,
  EditorContent,
  type Editor,
  type JSONContent,
} from "@tiptap/react";
import { buildEditorExtensions } from "@/lib/editor-extensions";
import { useSpellcheckPortRef } from "@/lib/spell/spellcheck-context";
import type { EditorHandle } from "@/components/Editor";
import { useDocWriteHandleOrNull } from "@/components/editor-layout/DocPipeline";
import {
  FLOAT_WRITE_META,
  useFloatEditable,
  useFloatMainSync,
} from "@/lib/float-sync";
import { FloatStatusStrip } from "@/floats/float-status-strip";
import { MAIN_REFUSED_WRITE_REASON } from "@/lib/float-write-back";
import { dispatchLanded } from "@/components/drop-mode/commit-seam";
// L3f-2: the marked-range resolver now lives in one shared util consumed by
// this float, the linkedRange lift-overlay hooks, and the text-range-move
// drop spec — see src/lib/linked-anchor-range.ts.
import { resolveLinkedAnchorRange } from "@/lib/linked-anchor-range";
import {
  checkLinkedRangeRepresentable,
  describeLinkedRangeRefusal,
  linkedRangeAsDoc,
  planLinkedRangeWriteBack,
  type LinkedRangeRefusal,
} from "@/lib/linked-range-writeback";
import { anyContent } from "@/lib/tiptap/bound-root";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { TextObjectFloatBodyProps } from "../types";
import {
  FLOAT_PROSE_EDITOR_CLASS,
  FloatBodyFrame,
  useRegistryHeaderLabel,
} from "./float-body-frame";

export function LinkedRangeBody({
  kind,
  cardKey,
  id: anchorId,
  editorRef,
  setHeaderLabel,
}: TextObjectFloatBodyProps<"linkedRange">) {
  const ref = editorRef as RefObject<EditorHandle | null>;
  const mainEditor = ref.current?.getEditor() ?? null;
  const floatId = `lrange:${anchorId}`;

  const seed = useMemo(() => {
    if (!mainEditor) {
      return {
        doc: { type: "doc", content: [{ type: "paragraph" }] } as JSONContent,
        missing: true,
      };
    }
    const range = resolveLinkedAnchorRange(mainEditor.state, anchorId);
    if (!range) {
      return {
        doc: { type: "doc", content: [{ type: "paragraph" }] } as JSONContent,
        missing: true,
      };
    }
    // No range write here: `useFloatMainSync` seeds (and thereafter tracks)
    // the live range itself on attach, and this memo runs during render —
    // before the hook exists.
    // A cut that cannot be taken seeds nothing — and the attach re-read
    // (`readSource`) refuses it, so an empty float can never write over the
    // range.
    return {
      doc: linkedRangeAsDoc(mainEditor.state.doc, range),
      missing: false,
    };
    // Seed once on mount; thereafter useFloatMainSync drives main→float.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorId]);

  // Heading/figure callback refs proxied to the MAIN editor's handle, threaded
  // into the factory's `callbacks` exactly as the paragraph/list floats. Unlike
  // the paragraph float (whose doc holds only a paragraph), a text range can
  // hold a heading, list, or figure, so these are not purely inert — they let
  // an embedded heading's label-rename confirm resolve against MAIN. The proxy is the shared
  // `useMainLabelRenameConfirm` (task 1695).
  const onConfirmLabelRenameRef = useMainLabelRenameConfirm(ref);


  // Thread the real docId so figure/graphics atoms inside the range resolve and
  // render their actual image (read-only), like the list float (Issue-4) — the
  // paragraph float passes null because it can hold no figure.
  const docId = useDocWriteHandleOrNull()?.docId ?? null;
  const docIdRef = useRef<string | null>(docId);
  docIdRef.current = docId;

  // A range the popout cannot represent (task 842's write door, below) —
  // declared here because it is the static half of the editability gate.
  const [refusal, setRefusal] = useState<LinkedRangeRefusal | null>(null);
  // THE float editability gate (task 1546): main's live read-only state ∧ this body's own static reason.
  const floatEditable = useFloatEditable(mainEditor, refusal === null);
  const spellcheckPortRef = useSpellcheckPortRef();
  const floatEditor = useEditor({
    // FCU factory — the SAME stack as the main editor + every other prose float
    // (`surface: "float"` drops the doc-wide numberers / folding / main-only
    // chrome). This WIDENS the schema so a selection spanning lists / display
    // math / figures / examples round-trips faithfully; the prior hand-rolled
    // StarterKit subset dropped those node types → blank popout.
    extensions: buildEditorExtensions({
      // Virgil's own spellchecker (task 518) — see `EditorExtensionsCtx`.
      spellcheckPortRef,
      surface: "float",
      editable: floatEditable,
      cardContext: true,
      // Select-all means the range's text, never the doc (task 1565).
      boundRoot: anyContent,
      callbacks: {
        onConfirmLabelRename: onConfirmLabelRenameRef,
      },
      docIdRef,
      // Heading/list title + heading structural writes inside the range proxy
      // to MAIN through this; the float's own onUpdate never fires from them,
      // so useFloatMainSync re-reads idempotently (no echo).
      host: { getMainEditor: () => ref.current?.getEditor() ?? null },
    }),
    content: seed.doc ?? EMPTY_FLOAT_DOC,
    editable: floatEditable,
    immediatelyRender: false,
    editorProps: {
      // A nested editor scrolls only its own box, never the document row (task 1424).
      handleScrollToSelection: scrollWithinOwnBox,
      attributes: {
        class:
          FLOAT_PROSE_EDITOR_CLASS,
      },
    },
    onUpdate({ editor }) {
      writeBackToMain(editor);
    },
  });

  // Task 842 — the write door. A write-back REPLACES the whole range, so it
  // may only land when the float held everything it replaces and main can
  // rebuild every child it writes; otherwise it refuses (no dispatch) and the
  // body says so. `planLinkedRangeWriteBack` asks both schemas; this only
  // dispatches or reports.

  // Takes the float editor from `onUpdate` itself rather than closing over
  // `floatEditor`, which is null on the render whose closure useEditor keeps.
  function writeBackToMain(floatEd: Editor) {
    const ed = ref.current?.getEditor();
    if (!ed) return;
    // The shared tracker's live range IS this float's range — it is mapped
    // through every main transaction (task 140), so it stays correct even on
    // the transactions the source-touch gate now skips. A second, locally
    // maintained copy would silently drift the moment a skip happened.
    const r = sourceRangeRef.current;
    if (!r) return;
    let plan: ReturnType<typeof planLinkedRangeWriteBack>;
    try {
      plan = planLinkedRangeWriteBack(
        ed.state,
        r,
        floatEd.getJSON(),
        floatEd.schema,
        anchorId,
      );
    } catch (err) {
      // A stale range (positions past the doc end) — nothing was written.
      console.warn("[linkedRange] write-back skipped — stale range", err);
      return;
    }
    if (!plan.ok) {
      if ("editRefused" in plan) {
        reportWrite({ status: "refused", reason: plan.editRefused });
      } else {
        reportRefusal(plan);
      }
      return;
    }
    // An unchanged echo means float and paper agree, so a banner from an
    // earlier refused edit (now undone) has nothing left to describe.
    if (!plan.tr) {
      reportWrite({ status: "unchanged" });
      return;
    }
    plan.tr.setMeta("addToHistory", false);
    plan.tr.setMeta(FLOAT_WRITE_META, floatId);
    // Measured, not assumed (task 1546): main's read-only enforcer drops the
    // write silently, and the float must say so rather than keep the text.
    reportWrite(
      dispatchLanded(ed, plan.tr)
        ? { status: "unchanged" }
        : { status: "refused", reason: MAIN_REFUSED_WRITE_REASON },
    );
    // No range write here. `useMainTransactionSync` ran synchronously inside
    // the dispatch above and already mapped the range through this
    // transaction AND its appended ones. Restating the root-only arithmetic
    // (`{r.from, r.from + slice.size}`) would agree in the ordinary case and
    // CLOBBER the tracker whenever a plugin resized the region on top of our
    // write — which is exactly the case where the tracker is the only one
    // that knows.
  }

  // Setting the refusal is all it takes to go read-only: it is the static half
  // of `floatEditable`, and `useFloatMainSync` keeps the editor at that gate.
  // Calling `setEditable` here would be a second door, and one that emits
  // `update` — re-entering `onUpdate`, this refusal, and the stack (task 1569).
  //
  // A write-time refusal is an EVENT, but it does not latch: the next re-read
  // of main (below) re-derives the verdict, so it clears the moment main and
  // the float converge on representable content — the same convergence the
  // sibling `writeRefusal` banner follows (task 1825).
  function reportRefusal(r: LinkedRangeRefusal) {
    console.warn(
      "[linkedRange] refused — the popout cannot represent this range; the " +
        "document was NOT modified.",
      { reason: r.reason, constructs: r.constructs, anchorId },
    );
    setRefusal((prev) => prev ?? r);
  }

  // Representability is a DERIVED property of what main holds right now, not a
  // latched mount-time event (task 1825). Every re-read — the attach seed
  // included, which is why there is no separate mount check — sets the refusal
  // to this read's verdict: null when the float schema can hold the range, the
  // refusal when it cannot. So a range that turns unrepresentable after mount
  // goes read-only BEFORE a keystroke is typed into a lossy view (and silently
  // discarded by the write door), and one that turns representable again
  // becomes editable with its stale notice gone. Identity-bailed so an
  // unchanged verdict costs no render. O(range), and it rides `readSource`,
  // which the source-touch gate already keeps off unrelated keystrokes.
  const settleRepresentability = useCallback(
    (verdict: { ok: true } | LinkedRangeRefusal) => {
      setRefusal((prev) => {
        if (verdict.ok) return prev === null ? prev : null;
        if (
          prev &&
          prev.reason === verdict.reason &&
          prev.constructs.join("\u0000") === verdict.constructs.join("\u0000")
        ) {
          return prev;
        }
        return verdict;
      });
    },
    [],
  );

  // Re-derive from the live mark whenever a transaction touched the range —
  // the mark's extent is the truth, and only it can tell us the run grew at a
  // boundary. The reported range re-arms the source-touch gate, so foreign
  // edits elsewhere in the doc no longer reach this read at all. A marked run
  // has no single node to resolve, so it resolves through the live door
  // (task 926): the snapshot's mapped anchor span bounds the walk to O(range).
  const readSource = useCallback(
    (doc: PMNode, _hint: unknown, state: EditorState) => {
      const range = resolveLinkedAnchorRange(state, anchorId);
      if (!range) {
        return {
          doc: { type: "doc", content: [{ type: "paragraph" }] } as JSONContent,
          missing: true,
        };
      }
      const sliced = linkedRangeAsDoc(doc, range);
      // `useFloatMainSync` only reads once the float editor exists, so its
      // schema is in hand here.
      if (floatEditor) {
        settleRepresentability(
          checkLinkedRangeRepresentable(floatEditor.schema, sliced),
        );
      }
      return {
        doc: sliced ?? EMPTY_FLOAT_DOC,
        missing: false,
        range,
      };
    },
    [anchorId, floatEditor, settleRepresentability],
  );

  const { sourceMissing, sourceRangeRef, writeRefusal, reportWrite } = useFloatMainSync({
    mainEditor,
    editable: floatEditable,
    floatEditor,
    floatId,
    readSource,
  });

  // Released-float header label. Reflects the mark's TRUE nature via the ONE
  // `linkedRange.computeLabel` in the registry (the same source the
  // lift-overlay's popout-mode header reads, so the two can't drift): a
  // transient selection grab → "Text selection"; a real annotation's range →
  // null, so the chrome keeps the static "Linked range". Re-runs when the main
  // editor resolves.
  useRegistryHeaderLabel("linkedRange", anchorId, mainEditor, setHeaderLabel);

  return (
    <FloatBodyFrame
      cardKey={cardKey}
      source={{ kind }}
      sourceMissing={sourceMissing}
      writeRefusal={writeRefusal}
      notice={refusal ? <RefusalNotice refusal={refusal} /> : null}
    >
      {/* No manual `.par-title-wrapper` here: the factory's paragraph
          NodeView now wraps each block itself (FCU), exactly like
          paragraph-body / list-body — a manual wrapper would double-nest. */}
      <EditorContent editor={floatEditor} />
    </FloatBodyFrame>
  );
}

const EMPTY_FLOAT_DOC: JSONContent = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

/**
 * Stated beside the body, like `SourceMissingBanner` and through the same
 * `FloatStatusStrip`: the float is showing a range it cannot represent, so it
 * is read-only and nothing was written.
 */
function RefusalNotice({ refusal }: { refusal: LinkedRangeRefusal }) {
  return (
    <FloatStatusStrip>
      This range holds {describeLinkedRangeRefusal(refusal)} the popout
      can&apos;t show — editing is off, nothing was changed.
    </FloatStatusStrip>
  );
}
