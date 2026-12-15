// @vitest-environment jsdom
/**
 * TASK 1824 — the in-place source pod answers a refused write exactly as its
 * float twin does (task 1700), through ONE shared voice
 * (`useSourcePodWriteVoice`).
 *
 *  1. CODE — the gate shuts between a keystroke and the re-render: the render
 *     still says editable, the enforcer drops the write, the door returns
 *     `"refused"`. Pre-1824 the in-place pod threw that away and CodeMirror
 *     kept showing the typed bytes (its `value` never changed, so its own
 *     value effect never ran). Now: banner up, CodeMirror remounted onto
 *     main's bytes; a later converging change clears the banner.
 *  2. DELETE — the confirm opened while editable outlives the gate; confirming
 *     used to dispatch a delete the enforcer dropped, silently.
 *  3. TITLE (float) — a shut gate used to only HIDE the float's title input,
 *     so it popped back into edit mode on its own when the gate reopened.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";

vi.mock("@/lib/storage", async () =>
  (await import("@/lib/__tests__/_mock-storage")).mockStorageModule(),
);

type CmProps = { value?: string; editable?: boolean; onChange?: (v: string) => void };
const cmMounts: CmProps[] = [];
let cmMountCount = 0;
vi.mock("@uiw/react-codemirror", async (importOriginal) => {
  const React = await import("react");
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    default: function CmStub(props: CmProps) {
      React.useEffect(() => {
        cmMountCount += 1;
      }, []);
      cmMounts.push(props);
      return <div data-testid="cm" />;
    },
  };
});
vi.mock("@tiptap/react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  NodeViewWrapper: ({ children, ...rest }: { children?: React.ReactNode }) => (
    <div {...rest}>{children}</div>
  ),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { render, cleanup, fireEvent, act, screen, within } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import type { Editor as TiptapEditor, JSONContent, NodeViewProps } from "@tiptap/react";
import SourcePodNodeView, { type SourcePodConfig } from "@/components/SourcePodNodeView";
import { SourcePodFloatBody } from "@/text-objects/floats/source-pod-body";
import { buildEditorExtensions } from "@/lib/editor-extensions";
import { MAIN_REFUSED_WRITE_REASON } from "@/lib/float-write-back";
import type { EditorHandle } from "@/components/Editor";

const UUID = "texref01";
const editors: Editor[] = [];

beforeEach(() => {
  cmMounts.length = 0;
  cmMountCount = 0;
});
afterEach(() => {
  cleanup();
  for (const e of editors.splice(0)) e.destroy();
});

const lastCm = () => cmMounts[cmMounts.length - 1];
const bannerShown = (c: HTMLElement) => c.textContent?.includes(MAIN_REFUSED_WRITE_REASON);

const CONFIG: SourcePodConfig = {
  kind: "texBlock",
  hostClass: "tex-block",
  sourceAttr: "code",
  chipLabel: ".tex",
  emptyLabel: "(empty .tex)",
};

function buildMain() {
  const editableRef = { current: true };
  const el = document.createElement("div");
  document.body.appendChild(el);
  const content: JSONContent = {
    type: "doc",
    content: [
      { type: "texBlock", attrs: { uuid: UUID, code: "A", parTitle: "Main title" } },
      { type: "paragraph", content: [{ type: "text", text: "after" }] },
    ],
  };
  const ed = new Editor({
    element: el,
    extensions: buildEditorExtensions({
      surface: "main",
      editableRef,
      cardContext: false,
      callbacks: {},
      docIdRef: { current: null },
      anchoredUuidsRef: { current: new Set<string>() },
      host: null,
    }),
    content,
  });
  editors.push(ed);
  ed.view.dom.setAttribute("data-editable", "true");
  return { ed: ed as unknown as TiptapEditor, editableRef };
}

function podPos(ed: TiptapEditor): number {
  let pos = -1;
  ed.state.doc.descendants((n, p) => {
    if (n.type.name === "texBlock" && n.attrs.uuid === UUID) {
      pos = p;
      return false;
    }
    return true;
  });
  return pos;
}
const podNode = (ed: TiptapEditor) => ed.state.doc.nodeAt(podPos(ed));

/** The docked pod over the LIVE node of a real main editor. */
function renderDocked() {
  const main = buildMain();
  const props = (): NodeViewProps =>
    ({
      node: podNode(main.ed),
      getPos: () => podPos(main.ed),
      editor: main.ed,
      updateAttributes: vi.fn(),
      deleteNode: () => {
        const pos = podPos(main.ed);
        const node = main.ed.state.doc.nodeAt(pos)!;
        main.ed.view.dispatch(main.ed.state.tr.delete(pos, pos + node.nodeSize));
      },
    }) as unknown as NodeViewProps;
  const view = render(<SourcePodNodeView {...props()} config={CONFIG} cardContext={false} />);
  const rerender = () =>
    view.rerender(<SourcePodNodeView {...props()} config={CONFIG} cardContext={false} />);
  return { ...main, view, rerender };
}

async function setGate(ed: TiptapEditor, open: boolean) {
  await act(async () => {
    ed.view.dom.setAttribute("data-editable", String(open));
    await Promise.resolve();
  });
}

describe("in-place source pod — a refused write has a voice (task 1824)", () => {
  it("a code write racing the gate shows main's bytes again, with the banner", () => {
    const { ed, editableRef, view, rerender } = renderDocked();
    expect(lastCm().value).toBe("A");
    const raced = lastCm().onChange!; // bound while the render still says editable
    editableRef.current = false; // the enforcer drops; the gate has not heard yet
    const mountsBefore = cmMountCount;
    act(() => raced("A typed during the handoff"));
    rerender();
    expect(podNode(ed)!.attrs.code).toBe("A");
    expect(bannerShown(view.container)).toBe(true);
    // CodeMirror was remounted onto main's bytes — its value prop alone could
    // not put them back, since main never changed.
    expect(lastCm().value).toBe("A");
    expect(cmMountCount).toBe(mountsBefore + 1);
  });

  it("a later converging change clears the banner", () => {
    const { ed, editableRef, view, rerender } = renderDocked();
    editableRef.current = false;
    act(() => lastCm().onChange!("dropped"));
    expect(bannerShown(view.container)).toBe(true);
    editableRef.current = true;
    act(() => {
      ed.view.dispatch(ed.state.tr.setNodeAttribute(podPos(ed), "code", "partner wrote this"));
    });
    rerender();
    expect(lastCm().value).toBe("partner wrote this");
    expect(bannerShown(view.container)).toBe(false);
  });

  it("a landed write raises no banner (the falsifying twin)", () => {
    const { ed, view, rerender } = renderDocked();
    act(() => lastCm().onChange!("A landed"));
    rerender();
    expect(podNode(ed)!.attrs.code).toBe("A landed");
    expect(bannerShown(view.container)).toBe(false);
  });

  it("a delete confirmed after the gate shut is reported, not silently dropped", async () => {
    const { ed, editableRef, view } = renderDocked();
    fireEvent.click(view.container.querySelector(".source-pod-delete")!);
    // The pen passes while the confirm is open — enforcer first, gate later.
    editableRef.current = false;
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete LaTeX block" }));
    expect(podNode(ed)?.type.name).toBe("texBlock");
    expect(bannerShown(view.container)).toBe(true);
  });

  it("a delete confirmed on a SHUT gate is refused without dispatching", async () => {
    const { ed, editableRef, view } = renderDocked();
    fireEvent.click(view.container.querySelector(".source-pod-delete")!);
    editableRef.current = false;
    await setGate(ed, false);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete LaTeX block" }));
    expect(podNode(ed)?.type.name).toBe("texBlock");
    expect(bannerShown(view.container)).toBe(true);
  });

  it("an editable delete still deletes (the falsifying twin)", () => {
    const { ed, view } = renderDocked();
    fireEvent.click(view.container.querySelector(".source-pod-delete")!);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete LaTeX block" }));
    expect(podPos(ed)).toBe(-1);
    expect(bannerShown(view.container)).toBe(false);
  });
});

describe("float source pod — a shut gate ENDS the title edit (task 1824, member 3)", () => {
  it("reopening the gate does not drop the user back into edit mode", async () => {
    const { ed, editableRef } = buildMain();
    const view = render(
      <SourcePodFloatBody
        cardKey={`textobject:texBlock:${UUID}`}
        id={UUID}
        editorRef={{ current: { getEditor: () => ed } as unknown as EditorHandle }}
        cardContext={false}
        setHeaderLabel={() => {}}
        config={{ kind: "texBlock", sourceAttr: "code", chipLabel: ".tex" }}
      />,
    );
    fireEvent.click(view.container.querySelector(".par-title-text")!);
    expect(view.container.querySelector(".par-title-input")).not.toBeNull();
    editableRef.current = false;
    await setGate(ed, false);
    expect(view.container.querySelector(".par-title-input")).toBeNull();
    editableRef.current = true;
    await setGate(ed, true);
    expect(view.container.querySelector(".par-title-input")).toBeNull();
  });
});
