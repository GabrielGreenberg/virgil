import { Node, Extension, mergeAttributes } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { UUID_ATTR_SPEC, stampTextObjectAttrs } from "./uuid-attr";
import { setTextIfChanged } from "./idempotent-dom";
import { chromeOnly } from "@/lib/view-only-chrome";
import { readDiffFor, touchedBlockPositions } from "./doc-structure";
import { isHistoryReplay } from "./history-replay";

/**
 * Clears parTitle (and uuid) from empty paragraphs.
 * This prevents stranded titles when a paragraph is split (e.g. Enter at start).
 *
 * Keystroke-sanctity (AGENTS.md): this never walks the whole doc. It consumes
 * the structural diff and inspects only the blocks the transaction touched
 * (via `touchedBlockPositions`), plus their immediate siblings so the
 * Enter-at-start split case still fires in either direction. A split copies
 * `parTitle` onto the new paragraph, then the block-uuid backfill runs as a
 * trailing transaction and re-uuids the duplicate — so `pendingDiff` describes
 * the re-uuid, not the split. If the stranded empty paragraph is the re-uuid'd
 * one it is a direct `addedBlocks` entry; if it kept its uuid it is the sibling
 * of the re-uuid'd content block. Scanning siblings covers both. Cost is
 * O(edit-size), never O(#blocks): a plain in-paragraph keystroke inspects
 * exactly the one typed block plus its two neighbours. The invariant "no empty
 * titled paragraph survives an edit" is held incrementally, so restricting to
 * the edit site is behaviour-preserving — a lingering empty-titled paragraph
 * can only ever appear where the edit happened.
 */
export const EmptyParagraphTitleCleaner = Extension.create({
  name: "emptyParagraphTitleCleaner",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("emptyParagraphTitleCleaner"),
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          // Task 1673: an Undo / Redo restores a state the user had — a
          // titled empty paragraph it brings back is theirs, not a stranded
          // split. A repair stands down on a history replay.
          if (isHistoryReplay(transactions)) return null;

          const pending = readDiffFor(transactions, newState);
          if (!pending) return null;
          // Gate: parTitle-cleanup only matters when a paragraph's content
          // changed (typing/deleting) or a block was added (split/paste).
          // Pure selection moves and non-paragraph edits skip.
          if (
            pending.addedBlocks.length === 0 &&
            pending.contentChangedUuids.size === 0
          ) {
            return null;
          }

          const { doc, schema } = newState;
          const paragraphType = schema.nodes.paragraph;
          let tr: typeof newState.tr | null = null;

          // Only the touched blocks (and their neighbours) can have just
          // become an empty titled paragraph — never the whole doc.
          for (const pos of touchedBlockPositions(pending, newState, doc, true)) {
            const node = doc.nodeAt(pos);
            if (!node || node.type !== paragraphType) continue;
            if (!node.attrs.parTitle) continue;
            // If paragraph has no text content, clear its title and uuid.
            if (node.textContent.trim() === "") {
              if (!tr) tr = newState.tr;
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, parTitle: null, uuid: null });
            }
          }

          return tr;
        },
      }),
    ];
  },
});

const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  author: "Author",
  date: "Date",
};

/** Block node with editable content, annotated "Title" / "Author" / "Date". */
export const TitleField = Node.create({
  name: "titleField",

  addOptions() {
    return {
      // Stamp gate for data-uuid/kind (2d): MAIN document surface only.
      surface: "float" as "main" | "float",
    };
  },
  group: "block textObject",
  content: "inline*",

  addAttributes() {
    return {
      field: { default: "title" },
      rawPrefix: { default: null },
      uuid: UUID_ATTR_SPEC.uuid,
      // Raw `\title[Short]{Long}` running-head argument (task 376) — opaque
      // LaTeX, the title twin of `heading.shortTitle` and
      // `figureBlock.shortCaption`. Source provenance with no editor surface,
      // so `rendered: false`; null when the source carried no bracket.
      shortTitle: { default: null, rendered: false },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="title-field"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "title-field",
        "data-field": HTMLAttributes.field,
      }),
      0,
    ];
  },

  addNodeView() {
    const opts = this.options;
    return ({ node }) => {
      let currentNode = node;
      const wrapper = document.createElement("div");
      wrapper.className = "title-field-wrapper";
      // 2d: NodeView-owned data-uuid/kind exposure (MAIN only) — at
      // construction AND in `update()` below (task 1442): this view keeps
      // itself across node changes, so the BlockUuidBackfill mint and a
      // paste/undo re-mint (AttrSteps) reach it only through `update()`.
      if (opts.surface === "main") stampTextObjectAttrs(wrapper, node, null);

      const content = document.createElement("div");
      content.className = `title-field-content${node.attrs.field === "title" ? " title-field-title" : ""}`;
      wrapper.appendChild(content);

      const annot = document.createElement("div");
      // A field-type hint ("Title", "Author") is editor chrome (task 535).
      annot.className = chromeOnly("title-field-annotation");
      annot.contentEditable = "false";
      annot.textContent = FIELD_LABELS[node.attrs.field as string] || node.attrs.field;
      wrapper.appendChild(annot);

      return {
        dom: wrapper,
        contentDOM: content,
        update(updatedNode) {
          if (updatedNode.type.name !== "titleField") return false;
          if (opts.surface === "main" && updatedNode.attrs.uuid !== currentNode.attrs.uuid) {
            stampTextObjectAttrs(wrapper, updatedNode, null);
          }
          currentNode = updatedNode;
          // Runs on every keystroke inside the field; the annotation's text
          // node is replaced only when the field kind changed (task 551).
          setTextIfChanged(
            annot,
            FIELD_LABELS[updatedNode.attrs.field as string] || updatedNode.attrs.field,
          );
          return true;
        },
      };
    };
  },
});

/**
 * Hidden atom block that stands in for `\maketitle`. The title block
 * is already visible in the editor as `titleField` nodes, so we don't
 * need to render the `\maketitle` command itself — but we do need a
 * node to round-trip through the LaTeX source.
 */
export const MaketitleMarker = Node.create({
  name: "maketitleMarker",

  addOptions() {
    return {
      // Stamp gate for data-uuid/kind (2d): MAIN document surface only.
      surface: "float" as "main" | "float",
    };
  },
  group: "block",
  atom: true,

  addAttributes() {
    return {
      uuid: UUID_ATTR_SPEC.uuid,
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="maketitle-marker"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "maketitle-marker",
        class: "maketitle-marker",
      }),
    ];
  },

  addNodeView() {
    const opts = this.options;
    return ({ node }) => {
      const wrapper = document.createElement("div");
      wrapper.className = "maketitle-marker";
      wrapper.setAttribute("data-type", "maketitle-marker");
      // 2d: NodeView-owned data-uuid/kind exposure (MAIN only). No update()
      // — PM recreates on node change, keeping the stamp fresh.
      if (opts.surface === "main") stampTextObjectAttrs(wrapper, node, null);
      return { dom: wrapper };
    };
  },
});
