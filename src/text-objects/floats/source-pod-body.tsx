"use client";

/**
 * THE source-pod float body — a CodeMirror pod over ONE string attr, for every
 * text-object kind whose model IS its bytes.
 *
 * Two wearers today (task 383): `texBlock` (its `code` attr) and `forestBlock`
 * (its `source` attr — the whole `\begin{forest}…\end{forest}` env). They
 * differ in the kind name, the attr name and two strings; everything else — the
 * hand-rolled sync, the title field, the pod framing, the source-missing banner
 * — is identical, and was identical by COPY the moment a second wearer existed.
 * The in-place twin of this split is `SourcePodNodeView`.
 *
 * Migrated from the deleted `src/components/TexBlockFloat.tsx`. The outer
 * FloatCard wrapper and header chrome now live in `FloatWindow` +
 * `FloatChrome`; this module is body-only. (The intermediate unified
 * `TextObjectFloat` that used to own them is itself deleted.)
 *
 * Content sync is hand-rolled because a source pod's content is a plain string
 * attr, not TipTap JSON — `useFloatMainSync`'s
 * TipTap-on-TipTap `setContent` half doesn't apply here:
 *   - main → float: `useMainTransactionSync` (the shared gated
 *     subscription from float-sync — own-write filter + docChanged gate)
 *     drives `syncFromMain`, which re-reads the target node's source /
 *     `parTitle` attrs into local state, refreshing CodeMirror.
 *   - float → main: CodeMirror's onChange writes the new source attr
 *     through the ONE source-pod door, `writeSourcePodAttrs` (task 1533).
 *
 * Title editing piggybacks on the same FLOAT_WRITE_META gating.
 */

import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import { SourcePodCodeMirror } from "@/components/source-pod-code-mirror";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorHandle } from "@/components/Editor";
import {
  findSourceNodeByUuid,
  type SourceRange,
} from "@/lib/float-source-range";
import { useFloatEditable, useMainTransactionSync } from "@/lib/float-sync";
import { writeSourcePodAttrs } from "@/lib/tiptap/source-pod-write";
import {
  MAIN_REFUSED_WRITE_REASON,
  nextWriteRefusal,
  type FloatWriteOutcome,
} from "@/lib/float-write-back";
import type { TextObjectFloatBodyProps } from "../types";
import { FloatTitleField } from "./float-title-field";
import {
  SOURCE_POD_TITLE_PLACEHOLDER,
  type SourcePodConfig,
} from "@/components/SourcePodNodeView";
import { FloatBodyFrame } from "./float-body-frame";

/**
 * What one source-pod kind contributes over the shared body — a SLICE of the
 * in-place pod's `SourcePodConfig`, and the wearers pass that config object
 * itself (`TEX_POD_CONFIG` / `FOREST_POD_CONFIG`), so the float cannot
 * restate the kind, attr or chip the docked pod shows (task 1694).
 *
 * `kind` is the `findSourceNodeByUuid` filter AND the float-id half of the
 * own-write meta, so both halves can never disagree. The float is deliberately
 * SOURCE-ONLY — a popout is where you go to edit the bytes — so only the
 * derivation's `banner` is read: a refusal badge must follow the block into
 * its float. The config MUST be module-scope stable (memo key).
 */
export type SourcePodFloatConfig = Pick<
  SourcePodConfig,
  "kind" | "sourceAttr" | "chipLabel" | "derive"
>;

export function SourcePodFloatBody({
  cardKey,
  id: uuid,
  editorRef,
  config,
}: TextObjectFloatBodyProps & { config: SourcePodFloatConfig }) {
  const { kind, sourceAttr, chipLabel, derive } = config;
  const ref = editorRef as RefObject<EditorHandle | null>;
  const mainEditor = ref.current?.getEditor() ?? null;
  // The float twin of the in-place pod's gate (task 728). Same signal, same
  // reason: every write below is an attr write on the MAIN doc, which
  // `readOnlyEnforcer` drops on a read-only / partner-claimed doc — so the
  // popped-out pod must refuse the typing rather than show it and lose it.
  // `SourcePodNodeView` states the whole argument.
  // Through the ONE float gate (task 1546's `useFloatEditable`), like every
  // TipTap float body — so a future static read-only reason reaches the pod
  // float too (task 1694).
  const mainEditable = useFloatEditable(mainEditor);

  const initial = useMemo(() => {
    let code = "";
    let title: string | null = null;
    if (mainEditor) {
      const src = findSourceNodeByUuid(mainEditor.state.doc, uuid, kind);
      if (src) {
        code = (src.node.attrs?.[sourceAttr] as string) ?? "";
        title = (src.node.attrs?.parTitle as string | null) ?? null;
      }
    }
    return { code, title };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uuid, kind, sourceAttr]);

  // This body owns its range ref because it drives the LOW-LEVEL
  // `useMainTransactionSync` (its source is a string attr, not a TipTap doc, so
  // the `useFloatMainSync` layer that would otherwise own the ref doesn't
  // apply). Same contract: `syncFromMain` re-arms it, the hook maps it through
  // every transaction and gates on it, and the write-back reads it as a hint.
  const sourceRangeRef = useRef<SourceRange | null>(null);

  const [code, setCode] = useState(initial.code);
  const [title, setTitle] = useState<string | null>(initial.title);
  const [sourceMissing, setSourceMissing] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);

  // ONE derivation per (kind, source) — the float reads only its `banner` half
  // (see `SourcePodFloatConfig.derive`), so a refusal travels with the block.
  const banner = useMemo(() => (derive ? derive(code).banner : null), [derive, code]);

  // The float's last REFUSED write, rendered through `FloatBodyFrame`'s
  // `WriteRefusedBanner` like every other float (task 1546), and folded by the
  // SAME rule the TipTap bodies use (`nextWriteRefusal`, task 1700).
  const [writeRefusal, setWriteRefusal] = useState<string | null>(null);
  // Bumped on a refused CODE write, as the CodeMirror mount's key. The
  // refusal re-reads main's code into `code` in the same batch as the typed
  // value was set, so `value` never changes between renders and CodeMirror's
  // own value effect never runs — its view would keep the refused bytes. A
  // refusal is rare (it needs the gate to shut mid-keystroke), so a remount
  // is the honest way to put main's bytes back on screen.
  const [podEpoch, setPodEpoch] = useState(0);

  // main → float: re-read the node's attrs into local state. Same-value
  // setState calls bail out of re-rendering, so this is a no-op when the
  // doc change didn't touch our block.
  //
  // A found source CONVERGES the float: its code and title now equal what
  // main holds, so a banner describing a refused edit no longer describes
  // anything (task 1700 — the twin of `useFloatMainSync`'s `onConverged`; a
  // partner edit or an Undo that brings main and the float back into
  // agreement used to leave "edit wasn't saved" up until the next keystroke).
  const syncFromMain = useCallback(() => {
    const ed = ref.current?.getEditor();
    if (!ed) return;
    const src = findSourceNodeByUuid(
      ed.state.doc,
      uuid,
      kind,
      sourceRangeRef.current,
    );
    // A null range re-opens the gate, so a disconnected float keeps looking
    // for its source and notices an undo that restores it.
    sourceRangeRef.current = src ? { from: src.start, to: src.end } : null;
    if (!src) {
      setSourceMissing(true);
      return;
    }
    setSourceMissing(false);
    const node: PMNode = src.node;
    setTitle((node.attrs?.parTitle as string | null) ?? null);
    setCode((node.attrs?.[sourceAttr] as string) ?? "");
    setWriteRefusal((prev) => (prev === null ? prev : null));
  }, [ref, uuid, kind, sourceAttr]);

  // The ONE write path for both of this float's fields (code and title), so
  // they report the same outcomes the same way (task 1546 — the title used to
  // return without a word on a missing source while the code raised the
  // banner, and neither noticed main refusing the write).
  //
  // Every ending is an OUTCOME (task 1700): a main that is not editable is a
  // REFUSAL, never a silent return — the field has already shown the typed
  // value (the title's blur-on-removal commit fires exactly as the pen passes
  // to a partner), so returning without a word left the float displaying a
  // value main never received. A refusal raises the banner AND re-reads main,
  // so the float never shows what main does not hold.
  const writeBackToMain = useCallback(
    (attrs: Record<string, unknown>) => {
      const ed = ref.current?.getEditor();
      if (!ed) return;
      const src = findSourceNodeByUuid(
        ed.state.doc,
        uuid,
        kind,
        sourceRangeRef.current,
      );
      if (!src) {
        setSourceMissing(true);
        return;
      }
      // The ONE source-pod door (task 1533): unrecorded whole-node replace,
      // which also ENDS main's history for this pod, so a main undo cannot
      // replay an older snapshot over what is typed here. Not dispatched at
      // all on a gate that is shut — the gate's answer is the refusal.
      const result = mainEditable
        ? writeSourcePodAttrs(ed.view, src.start, src.node, attrs, {
            kind: "float",
            floatId: `${kind}:${uuid}`,
          })
        : "refused";
      const outcome: FloatWriteOutcome =
        result === "refused"
          ? { status: "refused", reason: MAIN_REFUSED_WRITE_REASON }
          : result === "landed"
            ? { status: "landed", from: src.start, to: src.end }
            : { status: "unchanged" };
      if (outcome.status === "refused") {
        syncFromMain();
        if (sourceAttr in attrs) setPodEpoch((n) => n + 1);
      }
      setWriteRefusal((prev) => nextWriteRefusal(prev, outcome));
    },
    [ref, uuid, kind, sourceAttr, mainEditable, syncFromMain],
  );

  const handleChange = useCallback(
    (val: string) => {
      if (val === code) return;
      setCode(val);
      writeBackToMain({ [sourceAttr]: val });
    },
    [code, writeBackToMain, sourceAttr],
  );

  const commitTitle = useCallback(
    (next: string | null) => {
      setTitle(next);
      setEditingTitle(false);
      // Same door as the code write — so the title, too, is unrecorded like
      // every float write (it alone used to be history-recorded, and its
      // whole-node inverse reverted the float's code on a main Cmd-Z).
      writeBackToMain({ parTitle: next });
    },
    [writeBackToMain],
  );

  useMainTransactionSync({
    mainEditor,
    floatId: `${kind}:${uuid}`,
    onMainDocChanged: syncFromMain,
    sourceRangeRef,
  });

  return (
    <FloatBodyFrame
      cardKey={cardKey}
      sourceKind={kind}
      sourceMissing={sourceMissing}
      writeRefusal={writeRefusal}
    >
      {/* Body mirrors paragraph-body.tsx's chrome contract so the float
          honors the lifted-overlay spawn geometry exactly (L3e.2):
          TEXT_FLOAT_BODY_PAD_CLASS == TEXT_FLOAT_BODY_PAD_X/Y (32 / 16,
          float-policy — one source for both), so the pod width
          resolves to sourceWidth (502) == the source pod → the CM text-area
          is 444 == source/ghost → the code does NOT re-wrap on release. (The
          old `px-3` (12) title host + pod wrapper made the float pod
          2·(32−12)=40px too wide → released code re-wrapped at a different
          column.) The `.par-title-wrapper` collapses the untitled title slot
          to `absolute bottom:100%` (globals.css), matching the source pod +
          the lifted ghost, so the pod sits at the body's top with no vertical
          jump on release. */}
      <div
        className={`par-title-wrapper has-text${
          title ? " has-title" : mainEditable ? " has-add-btn" : ""
        }`}
      >
        <FloatTitleField
          title={title}
          editing={editingTitle && mainEditable}
          canEdit={mainEditable}
          onStartEdit={() => setEditingTitle(true)}
          onCommit={commitTitle}
          onCancel={() => setEditingTitle(false)}
          onClear={() => commitTitle(null)}
          placeholder={SOURCE_POD_TITLE_PLACEHOLDER}
        />
        <div className="par-body-container">
          {/* Pod framing reused from the in-place SourcePodNodeView
              (.source-pod → .source-pod-editor) so the released popout
              wears the same blue border + kind chip as the lifted ghost —
              no framing jump on release. The float omits the source's
              chevron / row-sensor / in-place delete (it has its own header
              close/jump chrome); only the visual frame is replicated.
              CodeMirror is left at its default content `height:auto` (like
              the source pod — no `height`/`style` prop) so the pod grows to
              the full code height and the released float shows EVERY line.
              `height:100%` clamped the `.cm-scroller` ~10px and clipped the
              last line (L3e.2). */}
          <div className="source-pod">
            {banner && <div className="source-pod-banner">{banner}</div>}
            <div className="source-pod-editor relative">
              {/* THE shared pod mount (source-pod-code-mirror.tsx) — the
                  same component the docked `SourcePodNodeView` renders, so
                  the released float frames identically by CONSTRUCTION
                  rather than by two hand-synced copies of one theme, and
                  inherits the identity-stable configuration that keeps a
                  keystroke from reconfiguring CodeMirror (task 729). */}
              <SourcePodCodeMirror
                key={podEpoch}
                value={code}
                onChange={handleChange}
                editable={mainEditable}
              />
              {/* Kind chip — the SHARED `.source-pod-corner` / `.source-pod-chip`
                  the in-place pod wears, so the released float frames identically
                  rather than by two copies of one utility string. */}
              <div className="source-pod-corner">
                <span className="source-pod-chip">{chipLabel}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </FloatBodyFrame>
  );
}
