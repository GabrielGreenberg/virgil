"use client";

/**
 * StyleEditorModal — create or edit a single Style entry. Reachable
 * from the Virgil-bar dropdown ("Add new style…", "Save current
 * preamble as new style…") and from the Manage Styles modal's "Edit"
 * row action.
 *
 * The middle pane is CodeMirror with the latex grammar (same setup as
 * the doc-bound CodeEditor, minus the persistence wiring). Validation
 * runs on every change; Save is gated behind it.
 *
 * **This dialog is the one in the app whose draft is the only copy of real
 * typed work** — a hand-authored LaTeX preamble — and `ManageStylesModal`
 * mounts it CONDITIONALLY, so every close path unmounts it and destroys that
 * draft. Before task 530 there was no dirty check anywhere in this file: one
 * stray click on the backdrop, or one Escape (which the shell deliberately does
 * NOT let CodeMirror swallow — the comment there names this very editor), threw
 * the whole edit away with no warning and no way back.
 *
 * It is therefore the shell's first `dismissGuard`. The DECISION not taken,
 * recorded so it is not re-proposed: do NOT fix this by making the component
 * always-mounted the way `BugReportWindow` and `AIWindow` are. Those hold ONE
 * draft; this is keyed per style and mounted three ways, so an always-mounted
 * instance needs a reset rule and gains a stale-preamble bug in its place.
 *
 * The discard prompt's WORDING lives here rather than in a shared policy leaf,
 * also deliberately: it would have exactly one caller (every other draft-holding
 * dialog in the census is legitimately `dismissIsFree`), and an SSOT ahead of
 * its first caller is the dead-SSOT shape task 515 retired. The census is what
 * makes a second one impossible to ship silently — and the second one is when
 * to lift this into a leaf both read.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { FONT_MONO } from "@/lib/font-stacks";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { virgilLatex } from "@/lib/codemirror/virgil-cm-language";
import { EditorState } from "@codemirror/state";
import SystemDialog, {
  SystemDialogBody,
  SystemDialogButton,
  SystemDialogFooter,
  SystemDialogHeader,
} from "./system-dialog";
import { useSystemDialog } from "./system-dialog-host";
import { Field, Input } from "./field-primitives";
import { SHIM_COMMAND_NAMES } from "@/lib/latex-requirements";
import {
  findDocumentBoundary,
  findLiveDocumentTokens,
} from "@/lib/latex-lexer";
import {
  CM_PALETTE_CORE,
  CM_PALETTE_OVERLAYS,
  CM_PALETTE_GUTTERS,
  withCmPalette,
} from "@/lib/codemirror/virgil-cm-palette";

const editorTheme = EditorView.theme(
  withCmPalette(
    {
      "&": {
        fontSize: "13px",
        fontFamily: FONT_MONO,
        backgroundColor: "var(--background)",
      },
      ".cm-content": { padding: "12px 0" },
      ".cm-line": { padding: "0 16px" },
      ".cm-gutters": {
        fontFamily: FONT_MONO,
        fontSize: "11px",
      },
    },
    CM_PALETTE_CORE,
    CM_PALETTE_GUTTERS,
    CM_PALETTE_OVERLAYS,
  ),
);


export interface StyleEditorResult {
  name: string;
  preamble: string;
}

interface StyleEditorModalProps {
  /** Initial state. Empty for "Add new"; pre-filled for "Edit". */
  initialName?: string;
  initialPreamble?: string;
  /** Optional subtitle shown under the title. */
  subtitle?: string;
  /** Title bar text. */
  title?: string;
  /** Existing names to reject on save (case-insensitive); the entry's
   *  own current name is filtered out by the caller before passing in. */
  takenNames?: string[];
  onSave: (result: StyleEditorResult) => void;
  onCancel: () => void;
}

interface ValidationResult {
  ok: boolean;
  /** First failing rule, or null if valid. */
  message: string | null;
}

function validatePreamble(text: string): ValidationResult {
  // LIVE occurrences only, through the one door (task 375). A hand-authored
  // style preamble routinely COMMENTS a marker out — a `% \end{document}` note,
  // or an alternative `% \begin{document}` line the author is toggling between
  // — and the private regex copies this replaced counted both, so a perfectly
  // valid blob was refused with a message naming a token the compiler never
  // sees.
  const { begins, ends } = findLiveDocumentTokens(text);
  if (begins.length === 0) {
    return { ok: false, message: "Missing \\begin{document}." };
  }
  if (begins.length > 1) {
    return { ok: false, message: "Found more than one \\begin{document}." };
  }
  if (ends.length > 0) {
    return {
      ok: false,
      message: "Preamble must not contain \\end{document}.",
    };
  }
  return { ok: true, message: null };
}

/** Normalize trailing whitespace so the blob always ends with
 *  `\begin{document}\n\n` — matches the contract used by
 *  `useDocumentStyle.setStyle` when re-assembling the .tex. */
function normalizePreambleTrailing(text: string): string {
  // Find the LIVE \begin{document} marker (task 375's one door — a
  // commented-out one in a hand-authored style preamble must not decide where
  // the blob ends) and ensure exactly two trailing \n.
  const { bodyStart } = findDocumentBoundary(text);
  if (bodyStart === -1) return text;
  return text.slice(0, bodyStart) + "\n\n";
}

export default function StyleEditorModal({
  initialName = "",
  initialPreamble = "",
  subtitle,
  title = "New style",
  takenNames = [],
  onSave,
  onCancel,
}: StyleEditorModalProps) {
  const [name, setName] = useState(initialName);
  const [preamble, setPreamble] = useState(initialPreamble);
  const nameRef = useRef<HTMLInputElement>(null);

  const validation = useMemo(() => validatePreamble(preamble), [preamble]);

  const trimmedName = name.trim();
  const nameTaken = useMemo(
    () =>
      takenNames.some((n) => n.toLowerCase() === trimmedName.toLowerCase()),
    [takenNames, trimmedName],
  );

  const nameError = trimmedName.length === 0
    ? "Name is required."
    : nameTaken
      ? "A style with this name already exists."
      : null;

  const canSave = !nameError && validation.ok;

  /* ── The dismissal guard (task 530) ──────────────────────────────────
     DIRTY is measured against what the editor OPENED with, so re-opening a
     style and closing it untouched still costs nothing — the pristine case has
     to stay free, or the prompt becomes furniture and people click through it.

     `danger` tone is the STYLE_GUIDE rule read literally: discarding destroys
     content with no undo. It also decides the keyboard, through
     `confirm-cue-policy`: a danger confirm cues CANCEL, so the Enter of someone
     who is already typing keeps their preamble rather than throwing it away
     (task 386's law, arriving at the prompt this task adds). */
  const systemDialog = useSystemDialog();
  const dirty = name !== initialName || preamble !== initialPreamble;
  const confirmDiscard = useCallback(async () => {
    if (!dirty) return true;
    return systemDialog.confirm({
      title: "Discard changes?",
      message:
        "This style's name and preamble haven't been saved. Discarding them can't be undone.",
      confirmLabel: "Discard",
      cancelLabel: "Keep editing",
      tone: "danger",
    });
  }, [dirty, systemDialog]);

  const handleSave = useCallback(() => {
    if (!canSave) return;
    onSave({
      name: trimmedName,
      preamble: normalizePreambleTrailing(preamble),
    });
  }, [canSave, trimmedName, preamble, onSave]);

  return (
    <SystemDialog
      open
      onClose={onCancel}
      size="xl"
      dismissGuard={confirmDiscard}
      initialFocus={() => {
        nameRef.current?.focus();
        nameRef.current?.select();
      }}
    >
      <SystemDialogHeader title={title} subtitle={subtitle} />

      <SystemDialogBody className="pb-2">
        <Field label="Name">
          {({ id }) => (
            <Input
              id={id}
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My style"
              className="w-full px-3 py-1.5 text-sm"
            />
          )}
        </Field>
        {nameError && (
          <p className="text-2xs text-error mt-1">
            {nameError}
          </p>
        )}
      </SystemDialogBody>

      <div className="px-5 pt-2 pb-2">
        <Field
          label={<>Preamble (everything before \begin&#123;document&#125;)</>}
          control="group"
        >
          {({ labelId }) => (
            <div
              className="border border-edge-subtle rounded-md overflow-hidden"
              style={{ height: "55vh" }}
            >
              <CodeMirror
                value={preamble}
                onChange={setPreamble}
                extensions={[
                  virgilLatex("style-editor"),
                  editorTheme,
                  EditorView.lineWrapping,
                  EditorState.tabSize.of(2),
                  // The editable surface is a contenteditable, not a labelable
                  // element — name it by the Field's label (task 869).
                  EditorView.contentAttributes.of({ "aria-labelledby": labelId }),
                ]}
                basicSetup={{
                  lineNumbers: true,
                  highlightActiveLine: true,
                  bracketMatching: true,
                  foldGutter: true,
                  indentOnInput: true,
                  closeBrackets: true,
                  autocompletion: false,
                }}
                height="100%"
                style={{ height: "100%" }}
              />
            </div>
          )}
        </Field>
        <div className="flex items-center justify-between mt-2 text-2xs">
          <span className="text-ink-subtle">
            Virgil markers (
            {SHIM_COMMAND_NAMES.map((n) => `\\${n}`).join(", ")}) are added
            automatically.
          </span>
          {validation.ok ? (
            <span className="text-[var(--positive-strong)]">✓ Valid</span>
          ) : (
            <span className="text-error">
              ✗ {validation.message}
            </span>
          )}
        </div>
      </div>

      <SystemDialogFooter>
        {/* Cancel asks too. It never enters the shell's door — a footer button
            calls its own handler — so without this the ONE dismissal the user
            performs deliberately would be the one that discards silently, which
            inverts the whole point. */}
        <SystemDialogButton
          variant="secondary"
          onClick={() => {
            void confirmDiscard().then((ok) => {
              if (ok) onCancel();
            });
          }}
        >
          Cancel
        </SystemDialogButton>
        <SystemDialogButton
          variant="primary"
          onClick={handleSave}
          disabled={!canSave}
          autoFocus
        >
          Save
        </SystemDialogButton>
      </SystemDialogFooter>
    </SystemDialog>
  );
}
