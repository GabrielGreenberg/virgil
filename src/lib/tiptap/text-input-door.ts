// The typed-text door for an editor that intercepts `beforeinput` itself.
//
// WHY THIS EXISTS (task 1768). A card body (`RichTextField`) intercepts every
// single-character `insertText` in the CAPTURE phase, preventDefaults it and
// dispatches its own insert — so Chrome never gets to split the empty
// Placeholder `<p><br class="ProseMirror-trailingBreak"></p>` into two
// paragraphs (one keystroke = one new paragraph). But preventDefault also
// means the DOM never changes, so ProseMirror's DOMObserver never reads a
// change, so `readDOMChange` never consults `handleTextInput` — and that prop
// is the ONLY trigger for typed `\cite{}`, `$…$`, `\footnote{`, `% `, and every
// TipTap InputRule. The interceptor had silently switched all of them off.
//
// THE RULE: an interceptor that swallows typed text must route it through the
// same chain PM's own input paths use (`editHandlers.keypress`,
// `readDOMChange`): offer the text to `handleTextInput` first, with the plain
// insert as `deflt`, and dispatch the plain insert only when no handler claims
// it. One door, so the interceptor and the chain cannot drift apart again.
import type { EditorView } from "@tiptap/pm/view";

/** Insert `text` over the current selection the way typing does: through the
 *  `handleTextInput` chain, falling back to a plain `insertText`. Returns
 *  whether a handler claimed the input. */
export function insertTextThroughInputChain(view: EditorView, text: string): boolean {
  const { from, to } = view.state.selection;
  const deflt = () => view.state.tr.insertText(text, from, to).scrollIntoView();
  const handled = !!view.someProp("handleTextInput", (f) =>
    f(view, from, to, text, deflt),
  );
  if (!handled) view.dispatch(deflt());
  return handled;
}

/** Whether a `beforeinput` event is plain single-line typed text this door
 *  takes over (composition, multi-line and non-text inputs take PM's own
 *  path). */
export function isInterceptableTextInput(e: InputEvent): e is InputEvent & { data: string } {
  if (e.inputType !== "insertText") return false;
  if (e.isComposing) return false;
  const data = e.data;
  if (data == null || data.length === 0) return false;
  return !/[\r\n]/.test(data);
}

/** Install the capture-phase typed-text interceptor on `view.dom`. Returns the
 *  disposer. See the module header for why it exists and why it must go
 *  through the input chain. */
export function installTypedTextInterceptor(view: EditorView): () => void {
  const dom = view.dom as HTMLElement;
  const onBeforeInput = (e: InputEvent) => {
    if (!isInterceptableTextInput(e)) return;
    if (!view.editable) return;
    e.preventDefault();
    insertTextThroughInputChain(view, e.data);
  };
  dom.addEventListener("beforeinput", onBeforeInput, true);
  return () => dom.removeEventListener("beforeinput", onBeforeInput, true);
}
