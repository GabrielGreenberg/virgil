import { Node, mergeAttributes } from "@tiptap/react";
import type { RefObject } from "react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { richJsonToPlainText, normalizeRichContent } from "@/lib/footnote-content";
import { generateShortId } from "@/lib/uuid";
import { mintCardAtomId } from "@/lib/tiptap/node-identity";
import { footnoteLabel, writeFootnoteNumbers } from "@/lib/footnote-numbering";
import { readDocStructure, readDiffFor } from "@/lib/tiptap/doc-structure";
import {
  setAttrIfChanged,
  setDataIfChanged,
  setTextIfChanged,
  setTitleIfChanged,
} from "@/lib/tiptap/idempotent-dom";
// Task 232: the structural DOM facets (`data-type` / `class`) are sourced from
// the atom SSOT instead of hardcoded literals, so a NodeView rename can't drift
// from ATOM_REGISTRY (that would silently kill InlineAtomGrab for this kind).
// Pinned by atom-selectable-parity.test.ts.
import {
  ATOM_REGISTRY,
  cardAtomEntityId,
  cardAtomLinkAttrs,
} from "@/lib/tiptap/atom-registry";
import { createLeafNodeView } from "@/lib/tiptap/leaf-node-view";
import { createViewLifetime, type ViewLifetime } from "@/lib/tiptap/view-lifetime";

const FOOTNOTE_ATOM = ATOM_REGISTRY.footnote;
// FN-A1-02: orphan-worthiness reads the SAME registry-driven content model as
// the delete-confirm (a title-only footnote counts), so the two never diverge.
import { cardHasContent } from "@/cards/has-content";
import { isInlineAtomLifecycleOn } from "@/lib/identity/inline-atom-lifecycle-flag";
import { pickFootnoteCarriedAttrs } from "@/lib/footnote-source-attrs";
// The shared `\footnote{…}` trigger regex, read through the typed-LaTeX census
// (task 639): the SAME object `footnote-commands` exports and the action
// registry's footnote row records as its `inputRulePattern`, so the typed
// surface and the registry can never recognize a different footnote vocabulary
// — and the table `assertActionCoverage` reconciles against is the one this
// rule actually matches with, not a description of it.
import { matchTypedLatexRule } from "./typed-latex-input-rules";
import { armTypedLatexRevert, typedLatexRevertSpec, typedSubjectBefore } from "./typed-latex-revert";
import { collabReadOnly } from "@/lib/tiptap/collab-read-only-gate";
import { rangeHoldsOnlyText } from "@/lib/tiptap/typed-prose-gate";
// CHIP 4b: the PM→React bridge the typed-LaTeX `\footnote{}` input rule uses to
// register the footnote CARD (the atom is still inserted synchronously below).
// Replaces the DEAD `virgil-footnote-created` CustomEvent (zero listeners) —
// one typed entrypoint into the registry's `footnote.run`, which now applies
// the SAME pristine + pinned lifecycle the menu's Footnote gets.
import { runEditorAction } from "@/lib/actions/editor-actions-bridge";
// Task 061: the cross-surface applicability SSOT — the typed `\footnote{}`
// input rule honors the SAME curated per-kind set the menus consult. Footnote
// IS allowed in a `titleField` (see TITLE_FIELD_ACTIONS) but NOT in a non-prose
// block, resolved by the caret's containing block kind.
import {
  posHostsInlineAtom,
} from "@/text-objects/text-object-registry";
import { withClipboardCodec } from "@/lib/tiptap/attr-clipboard-codec";
import { dispatchFootnoteClick } from "@/lib/pane-click-origin";

// Options accepted by the Footnote extension. `idGenerator` lets a host
// (e.g. the Library Reader) substitute a different ID strategy for newly
// created footnotes. Defaults to the 4-char hex generator with collision
// avoidance against the existing footnote IDs in the document.
export interface FootnoteOptions {
  idGenerator: (existing: Set<string>) => string;
  /**
   * Live ref to the owning editor's docId. Read at click time onto the
   * marker click (task 1252 — it names its ORIGIN doc), and threaded onto the
   * deferred `virgil-footnote-orphaned` event so the per-pane orphan bridge can route
   * each orphan to its ORIGINATING doc's store — without this, under multi-doc
   * keep-alive a teardown in doc A bleeds into doc B's Footnotes panel
   * (FN-A2-03). Null on surfaces with no doc identity (cards / floats / the
   * Reader's id-substitution path).
   */
  docIdRef?: RefObject<string | null> | null;
}

/**
 * The flag-OFF twin of the reconciler's liveness clear (task 1675). Fired
 * (deferred, AFTER any `virgil-footnote-orphaned` of the same transaction) on
 * every transaction that changes the footnote set or order, carrying the ids of
 * every footnote now LIVE in the document. The per-pane orphan bridge drops any
 * orphan record whose footnote is live — the atom can never be anchored AND
 * orphan (FN-A1-03). Liveness, not the shape of the restore, is the question:
 * an Undo that brings a deleted footnote back does not always surface as
 * `addedFootnotes`, and a drop from the panel is just another way to be live.
 */
export const FOOTNOTE_LIVE_EVENT = "virgil-footnote-live";

export interface FootnoteLiveDetail {
  liveIds: string[];
  docId: string | null;
}

export const Footnote = Node.create<FootnoteOptions>({
  name: "footnote",
  group: "inline",
  inline: true,
  atom: true,
  // PM otherwise creates a NodeSelection on mousedown for inline atoms,
  // and that selection transaction defaults to `scrollIntoView: true` —
  // which scrolls the row by ~100px before our click handler can route
  // to placeSelectedCard. `atom: true` still keeps Backspace
  // deletion working (single-unit deletion). Repositioning is the
  // `InlineAtomGrab` gesture (mousedown → drop-mode), NOT native HTML5
  // drag. A `contenteditable="false"` island is natively draggable by
  // default, though — so each NodeView sets `dom.draggable = false`
  // (below); otherwise a real-mouse press starts a native drag whose
  // drag-detection swallows the mousemove stream the grab gesture needs.
  selectable: false,

  addOptions() {
    return {
      idGenerator: (existing: Set<string>) => generateShortId(existing),
      docIdRef: null,
    };
  },

  addAttributes() {
    // Every attr round-trips the HTML clipboard through the ONE codec (task
    // 1068) — `data-attr-*`, JSON-valued — so a cut/paste carries the rich
    // `content` (not "[object Object]"), `thanks`, `\footnote[3]` and the ids.
    // The presentational `data-link-*` / `data-thanks` below are a separate
    // lane (chrome + CSS read them); the clipboard never reads them back.
    return withClipboardCodec({
      // Tiptap JSONContent doc — see normalizeRichContent for accepted shapes.
      // Default null so every footnote node owns its own object (avoids the
      // single-shared-default-mutation footgun).
      content: { default: null },
      number: { default: 1 },
      title: { default: "" },
      // footnoteId persists in JSON; `data-link-id` carries the same value as
      // the canonical presentational address.
      footnoteId: { default: "" },
      // Unified link attrs — also rendered as data-link-* via renderHTML below.
      linkId: { default: "" },
      linkKind: { default: "footnote" },
      linkCard: { default: "" },
      // True when this footnote originated from a `\thanks{...}` (typically
      // inside `\author{...}`) rather than a `\footnote{...}`. Drives the
      // serializer to round-trip back to `\thanks{...}` and the panel/omni
      // card to overline as ACKNOWLEDGEMENT instead of FOOTNOTE.
      thanks: { default: false },
      // Raw `\footnote[3]{…}` mark override (task 376 M5) — LaTeX's "print
      // this mark instead of the counter". Carried byte-for-byte for the
      // serializer, and honoured in Virgil's chrome (task 1517): the numberer
      // gives it no number and does not step the counter for it, and every
      // surface prints `footnoteLabel` (`footnote-numbering.ts`). Null on a
      // plain `\footnote`; never set on a `\thanks`, which has no optional
      // argument.
      numberOverride: { default: null },
      // The argument space between `[3]` and `{…}` (`\footnote[3] {x}`),
      // verbatim, so the first save is byte-identical (task 1858).
      numberOverrideGap: { default: null },
    });
  },

  parseHTML() {
    return [{ tag: `span[data-type="${FOOTNOTE_ATOM.domType}"]` }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": FOOTNOTE_ATOM.domType,
        class: FOOTNOTE_ATOM.domClass,
        // The ONE marker-attr builder (task 1745) — the live NodeView's
        // `paint` writes the same entries, so clipboard HTML and live DOM
        // carry the same id.
        ...cardAtomLinkAttrs(node),
        ...(node.attrs.thanks ? { "data-thanks": "true" } : {}),
      }),
      footnoteLabel(node.attrs),
    ];
  },

  addProseMirrorPlugins() {
    const nodeType = this.type;
    const idGenerator = this.options.idGenerator;
    const docIdRef = this.options.docIdRef;
    // The orphan detector's deferred-event scope (task 844) — see its plugin.
    let orphanLifetime: ViewLifetime | null = null;
    // Task 991: Backspace right after a typed `\footnote{…}` gives the literal
    // back (in practice the new card takes focus, which disarms it — see
    // `typed-latex-revert.ts`).
    const footnoteRevert = typedLatexRevertSpec("footnote", "footnoteInput");
    return [
      new Plugin({
        key: footnoteRevert.key,
        state: footnoteRevert.state,
        props: {
          handleDOMEvents: footnoteRevert.handleDOMEvents,
          handleTextInput(view, from, _to, text) {
            // CHIP 7b: uniform collab read-only gate (same rationale as
            // citation.ts). PM suppresses input on a non-editable view; guard
            // explicitly so typed-`\footnote{}` refuses uniformly with the other
            // typed-LaTeX surfaces via the shared SSOT when the partner holds
            // the pen.
            if (collabReadOnly(view)) return false;
            if (text !== "}") return false;
            const { state } = view;
            // The ONE inline-atom door (task 740) — it asks BOTH halves: the
            // curated POLICY (task 061: a non-prose block greys `footnote` out;
            // a `titleField` permits it) and the SCHEMA (task 396: a markless
            // `text*` block would be torn). The two are different questions
            // that coincide for the markless verbatim blocks only by
            // construction of the curated set, which is why the door asks both.
            // Caret form, deliberately (task 428): the typed match lies inside
            // ONE textblock, so `from` names every block the rule reaches.
            if (!posHostsInlineAtom(state.doc, from, nodeType)) return false;
            const subject = typedSubjectBefore(state, footnoteRevert.key, from, 200, text);
            const match = matchTypedLatexRule("footnote", subject);
            if (!match) return false;
            const content = normalizeRichContent(match[1]);
            // ONE cross-kind id namespace (task 1720 → `mintCardAtomId`).
            const footnoteId = mintCardAtomId(state.doc, idGenerator);
            const start = from + 1 - match[0].length;
            // Task 578: the typed `\footnote{…` must be text end to end — an
            // inline atom inside the match window would be swallowed.
            if (!rangeHoldsOnlyText(state.doc, start, from)) return false;
            // `from` is the PRE-insert caret (the typed "}" is not yet in the
            // doc), so replace `start..from` and let the atom consume the "}".
            const trFixed = state.tr.replaceWith(
              start,
              from,
              nodeType.create({ content, footnoteId, number: 0 })
            );
            // Numbers come from the ONE rule (task 725) — this walk collects
            // positions, `writeFootnoteNumbers` decides the values, so the
            // `\thanks` exemption and the equality bail cannot drift from the
            // `appendTransaction` numberer below.
            const typedPositions: number[] = [];
            trFixed.doc.descendants((node, pos) => {
              if (node.type.name === "footnote") typedPositions.push(pos);
              return true;
            });
            writeFootnoteNumbers(trFixed, typedPositions);
            view.dispatch(armTypedLatexRevert(trFixed, footnoteRevert.key, from, _to, text));
            // Register the panel card via the registry's `footnote.run`
            // (surface "typed"). The bridge ADOPTS this just-inserted atom (via
            // `createFootnote({ existingFootnoteId })` — pinned, NO re-insert)
            // and soft-routes into omni (backlog #2). Replaces the DEAD
            // `virgil-footnote-created` event (zero listeners).
            //
            // Pristine ONLY for a truly blank `\footnote{}` (no body between
            // the braces) so it aligns with the menu's empty footnote (blank →
            // click-away-discardable). A `\footnote{some text}` carries real
            // body content, so we pass `pristine:false` — the click-away
            // discarder must NOT reap a footnote the user typed prose into.
            const pristine = match[1].trim().length === 0;
            // Task 642: origin-carrying dispatch. `Footnote` is opt-in in the
            // borrowed schemas (footnotes cannot nest, so a default `"card"`
            // body omits it), but an `"excerpt"` body forces it in — so this
            // rule DOES fire inside a nested editor, where the pre-642 dispatch
            // built the card against the active PANE's caret. The outcome is
            // warned in dev: the atom above already landed and would otherwise
            // be orphaned in silence.
            runEditorAction(view, "footnote", {
              surface: "typed",
              payload: { footnoteId, pristine },
            });
            return true;
          },
        },
      }),
      // Orphan detector + auto-renumber plugin.
      //
      // Orphan detection + auto-renumber. Both consume the typed diff
      // already computed by DocStructureObserver — zero doc walks per
      // keystroke that doesn't touch a footnote node. The renumber
      // pass walks the index's `footnotes` array (in doc order), which
      // is at most one entry per footnote in the doc.
      //
      // The orphan event is deferred one tick (it leaves the dispatch before
      // listeners run a React setState), and that tick is bounded by the
      // EDITOR, not the wall clock (task 844): the plugin's view owns a
      // `ViewLifetime` disposed on `destroy()`, so a footnote deleted in the
      // same turn its editor is torn down (doc switch, float close, test
      // teardown) announces nothing against a dead pane. A reconfigure
      // re-mounts plugin views, so each mount gets a fresh scope; a
      // view-less state (headless apply) has no pane to tell.
      new Plugin({
        key: new PluginKey("footnoteOrphanDetector"),
        view() {
          const mine = createViewLifetime();
          orphanLifetime = mine;
          return {
            destroy() {
              mine.dispose();
              if (orphanLifetime === mine) orphanLifetime = null;
            },
          };
        },
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const diff = readDiffFor(transactions, newState);
          if (!diff) return null;

          // Orphan dispatch — only when footnote nodes vanished.
          //
          // W2 cutover: flag-ON the bus reconciler (`useInlineAtomLifecycle`)
          // owns orphan upsert/clear off the SAME structural diff, so the
          // legacy `virgil-footnote-orphaned` event web is RETIRED — emitting
          // it would race a second writer at the (now-dormant) shell store.
          // Short-circuit the emission on the flag path; flag-OFF it is the
          // sole orphan source, byte-identical to today. The renumber pass
          // below is flag-agnostic and always runs.
          const footnoteSetChanged =
            diff.addedFootnotes.length > 0 ||
            diff.removedFootnotes.length > 0 ||
            diff.footnoteOrderChanged;
          const legacyOrphanWeb = footnoteSetChanged && !isInlineAtomLifecycleOn();
          // Live footnote ids after this transaction — the liveness the
          // orphan record is DERIVED from (task 1675). Read off the structure
          // snapshot the renumber pass below reads anyway; only a footnote
          // change reaches here, never a plain keystroke.
          const liveIds = legacyOrphanWeb
            ? new Set(readDocStructure(newState).footnotes.map((f) => f.id))
            : null;
          if (legacyOrphanWeb && diff.removedFootnotes.length > 0) {
            // A removed entry carries the body it left with (task 1072) —
            // read from the one doc its `pos` addresses. Re-resolving that
            // pos against `oldState` was right only when the deleting step
            // opened the first transaction this appender was handed.
            for (const removed of diff.removedFootnotes) {
              // Re-added in the same transaction (a move) — still live, so
              // not an orphan (the reconciler's same rule).
              if (liveIds?.has(removed.id)) continue;
              // EVERY carried attr rides the event (task 1073) — the body
              // alone orphaned a title-only footnote as an empty card and a
              // `\thanks` / `\footnote[3]` as a plain `\footnote`. The pick
              // is the `footnote-source-attrs` SSOT's, the same one the
              // flag-ON reconciler builds its record from.
              const carried =
                removed.removedCarried ??
                pickFootnoteCarriedAttrs({ title: removed.title, thanks: removed.thanks });
              // FN-A1-02: orphan-worthiness counts the `\footnote` title
              // (`\thanks` acknowledgement label), not just the body — a
              // title-only footnote whose marker is deleted IS recoverable, so
              // it must orphan. Routed through the shared `cardHasContent` so
              // this gate and the delete-confirm read the SAME content model.
              if (cardHasContent("footnote", carried)) {
                const originDocId = docIdRef?.current ?? null;
                orphanLifetime?.setTimeout(() => {
                  window.dispatchEvent(
                    new CustomEvent("virgil-footnote-orphaned", {
                      detail: { footnoteId: removed.id, carried, docId: originDocId },
                    }),
                  );
                }, 0);
              }
            }
          }

          // Liveness sweep (task 1675): any orphan record whose footnote is
          // live again — Undo of a delete, Redo of an insert, a drop back from
          // the panel — is cleared. Scheduled AFTER this transaction's orphan
          // events on the same lifetime, so it sees them.
          if (liveIds) {
            const detail: FootnoteLiveDetail = {
              liveIds: [...liveIds],
              docId: docIdRef?.current ?? null,
            };
            orphanLifetime?.setTimeout(() => {
              window.dispatchEvent(new CustomEvent(FOOTNOTE_LIVE_EVENT, { detail }));
            }, 0);
          }

          // Renumber only when the footnote set or order changed.
          // Typing a character that doesn't touch a footnote node skips
          // entirely — `addedFootnotes`, `removedFootnotes`, and
          // `footnoteOrderChanged` are all empty.
          if (!footnoteSetChanged) return null;

          const structure = readDocStructure(newState);
          const footnotes = structure.footnotes;
          if (footnotes.length === 0) return null;

          // The ONE rule (task 725): `writeFootnoteNumbers` owns the `\thanks`
          // exemption AND the per-node equality bail, so an unchanged sequence
          // still returns null and costs no observer fan-out.
          const tr = writeFootnoteNumbers(
            newState.tr,
            footnotes.map((f) => f.pos),
          );

          return tr.steps.length > 0 ? tr : null;
        },
      }),
    ];
  },

  addNodeView() {
    const docIdRef = this.options.docIdRef;
    return ({ node, getPos }) =>
      // Task 840: the click reads the LIVE node, so an id re-minted in place
      // (paste de-dupe, undo) opens ITS card, not the mount-time one.
      createLeafNodeView({
        node,
        getPos,
        className: FOOTNOTE_ATOM.domClass,
        dataType: FOOTNOTE_ATOM.domType,
        paint(dom, next) {
          // Idempotence-gated (task 551): the numberer touches every footnote
          // node after a structural change, and a marker whose number did not
          // move must not replace its text node or invalidate its style.
          // The `data-footnote-id` SPELLING comes from the row, like `data-type`
          // and the class (task 645) — it is what the drag ghost strips and
          // the hover bridge reads, and both of those now read it from there too.
          // The VALUE is the registry's id door (task 1636): per-kind id, else
          // the `linkId` mirror — what the grab compares it against.
          // Task 1745: the id attr AND the `data-link-*` contract attrs come
          // from the ONE builder `renderHTML` also spreads.
          for (const [name, value] of Object.entries(cardAtomLinkAttrs(next))) {
            setAttrIfChanged(dom, name, value);
          }
          setDataIfChanged(dom, "thanks", next.attrs.thanks ? "true" : null);
          setTextIfChanged(dom, footnoteLabel(next.attrs));
          setTitleIfChanged(dom, richJsonToPlainText(next.attrs.content));
        },
        // Click on the marker just routes the user to the side panel — the
        // panel hosts the full Tiptap mini editor for footnote bodies now.
        onClick({ node: current, dom }) {
          // The registry's id door (task 1745): a mirror-only footnote clicks
          // through to the id it paints, rather than bailing.
          const footnoteId = cardAtomEntityId(current);
          if (!footnoteId) return;
          const rect = dom.getBoundingClientRect();
          // Names its ORIGIN doc (task 1252): the shell's bridge routes a
          // click from a non-current pane (the Library Reader) into that
          // pane's own host, never the editor's store / prefs.
          dispatchFootnoteClick({
            docId: docIdRef?.current ?? null,
            footnoteId,
            clickY: rect.top,
          });
        },
      });
  },
});
