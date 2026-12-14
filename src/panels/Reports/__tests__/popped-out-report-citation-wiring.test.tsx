// @vitest-environment jsdom
//
// Task 2026-12-14-1814 — a popped-out Report / Report Request card drops a
// citation exactly like the docked panel does.
//
// The float host (`src/cards/floats/index.tsx`) renders `<ReportCard>` /
// `<ReportRequestCard>` with NONE of the citation / editor-focus props the
// docked and omni hosts thread. Pre-fix a `\cite{}` dropped into that body
// showed the raw command and was never registered, and focusing it never
// claimed the pane's toolbars. The fix resolves the wiring at the LEAF
// (`RichTextField` → CitationDisplayContext, `EditableCard` → EditorRefContext)
// so no host can forget it. These tests mount the cards EXACTLY as the float
// host does (isPoppedOut, no wiring props) inside the pane's two providers.
//
// TEETH: drop the `?? citationDisplayCtx?.…` fallback in RichTextField and the
// drop legs go red (raw command, no registration); drop the
// `?? editorRefCtx?.setOverrideEditor` fallback in EditableCard and the focus
// leg goes red.
import { describe, expect, it, vi, afterEach } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

const captured: { editors: import("@tiptap/core").Editor[] } = { editors: [] };
vi.mock("@tiptap/react", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@tiptap/react")>();
  return {
    ...mod,
    useEditor: (...args: Parameters<typeof mod.useEditor>) => {
      const ed = mod.useEditor(...args);
      if (ed && !captured.editors.includes(ed)) captured.editors.push(ed);
      return ed;
    },
  };
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { act, cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import type { ReactElement } from "react";
import { ReportCard } from "@/panels/Reports/ReportCard";
import { ReportRequestCard } from "@/panels/Reports/ReportRequestCard";
import { CitationDisplayProvider } from "@/components/editor-layout/contexts/citation-display";
import { EditorRefProvider } from "@/components/editor-layout/contexts/editor-ref";
import { MIME_CITATION } from "@/lib/marginalia";
import type {
  ReportCard as ReportCardData,
  ReportRequestCard as ReportRequestCardData,
} from "@/lib/types";

afterEach(() => {
  cleanup();
  captured.editors = [];
});

const body = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "alpha bravo" }] }],
};

const report: ReportCardData = {
  kind: "report",
  id: "rep-1",
  createdAt: "2026-12-13T00:00:00Z",
  author: "human",
  title: "A report",
  text: "alpha bravo",
  content: body,
  links: [],
} as unknown as ReportCardData;

const request: ReportRequestCardData = {
  kind: "report-request",
  id: "req-1",
  createdAt: "2026-12-13T00:00:00Z",
  text: "alpha bravo",
  content: body,
  aiRequest: false,
  links: [],
} as unknown as ReportRequestCardData;

const noop = () => {};

function mountInPane(card: ReactElement) {
  const getCitationDisplayText = vi.fn((cmd: string) => `STYLED(${cmd})`);
  const onCitationCreated = vi.fn((cmd: string) => ({
    id: "registered-cite",
    displayText: `CREATED(${cmd})`,
  }));
  const setOverrideEditor = vi.fn();
  render(
    <EditorRefProvider
      value={{ editorInstance: null, editorRef: { current: null }, setOverrideEditor }}
    >
      <CitationDisplayProvider value={{ getCitationDisplayText, onCitationCreated }}>
        {card}
      </CitationDisplayProvider>
    </EditorRefProvider>,
  );
  const editor = captured.editors.find((e) => e.schema.nodes.citation);
  if (!editor) throw new Error("the popped-out card minted no body editor");
  return { editor, getCitationDisplayText, onCitationCreated, setOverrideEditor };
}

/** Fire a MIME_CITATION drop through the body's real `handleDrop` prop.
 *  jsdom has no layout, so `posAtCoords` is pinned to just after "alpha". */
function dropCitation(editor: Editor, command: string) {
  const view = editor.view;
  (view as unknown as { posAtCoords: () => { pos: number; inside: number } }).posAtCoords =
    () => ({ pos: 6, inside: -1 });
  const data = new Map<string, string>([[MIME_CITATION, JSON.stringify({ command })]]);
  const event = {
    clientX: 0,
    clientY: 0,
    preventDefault: () => {},
    dataTransfer: { getData: (t: string) => data.get(t) ?? "" },
  } as unknown as DragEvent;
  let handled = false;
  act(() => {
    handled = !!view.someProp("handleDrop", (f) => f(view, event, view.state.doc.slice(0, 0), false));
  });
  return handled;
}

function citationNodes(editor: Editor) {
  const out: Record<string, unknown>[] = [];
  editor.state.doc.descendants((n) => {
    if (n.type.name === "citation") out.push(n.attrs);
  });
  return out;
}

const cases: [string, () => ReactElement][] = [
  [
    "ReportCard",
    () => (
      <ReportCard
        report={report}
        selected={false}
        onUpdate={noop}
        onUpdateTitle={noop}
        onDelete={noop}
        onSelect={noop}
        isPoppedOut
      />
    ),
  ],
  [
    "ReportRequestCard",
    () => (
      <ReportRequestCard
        request={request}
        selected={false}
        onUpdate={noop}
        onDelete={noop}
        onSelect={noop}
        isPoppedOut
      />
    ),
  ],
];

describe("popped-out report cards take citation + focus wiring from the pane (task 1814)", () => {
  for (const [name, card] of cases) {
    it(`${name}: a dropped \\cite registers through the pane and shows the styled label`, () => {
      const { editor, onCitationCreated } = mountInPane(card());
      expect(dropCitation(editor, "\\cite{smith2020}")).toBe(true);
      expect(onCitationCreated).toHaveBeenCalledWith("\\cite{smith2020}");
      const cites = citationNodes(editor);
      expect(cites).toHaveLength(1);
      expect(cites[0].citationId).toBe("registered-cite");
      expect(cites[0].displayText).toBe("CREATED(\\cite{smith2020})");
      expect(cites[0].displayText).not.toBe("\\cite{smith2020}");
    });

    it(`${name}: focusing the body claims the pane's toolbar override editor`, () => {
      const { editor, setOverrideEditor } = mountInPane(card());
      act(() => {
        editor.emit("focus", {
          editor,
          event: new FocusEvent("focus"),
          transaction: editor.state.tr,
        });
      });
      expect(setOverrideEditor).toHaveBeenCalledWith(editor);
    });
  }
});
