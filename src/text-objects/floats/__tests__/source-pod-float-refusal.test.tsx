// @vitest-environment jsdom
/**
 * TASK 1700 — the source-pod float never shows a value main does not hold, and
 * its "edit wasn't saved" banner converges like every other float's.
 *
 * Two gaps the TipTap float bodies did not have:
 *  1. SILENT DROP — `writeBackToMain` opened with `if (!mainEditable) return;`
 *     AFTER the field had already set local state, so a write racing the pen
 *     handoff left the float showing bytes main never received, with no
 *     banner. Now a shut gate is a REFUSAL: banner up, local state re-read.
 *  2. STUCK BANNER — `syncFromMain` re-read main into local state but never
 *     cleared `writeRefusal`, so main and the float agreeing again (a partner
 *     edit, an Undo) left the banner up until the next keystroke.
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

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

import { render, cleanup, fireEvent, act } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/react";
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

function texDoc(): JSONContent {
  return {
    type: "doc",
    content: [
      { type: "texBlock", attrs: { uuid: UUID, code: "A", parTitle: "Main title" } },
      { type: "paragraph", content: [{ type: "text", text: "after" }] },
    ],
  };
}

/** A main editor whose two read-only halves are driven separately: the
 *  enforcer's `editableRef` (what drops a transaction) and `data-editable`
 *  (what the float's gate observes). */
function buildMain() {
  const editableRef = { current: true };
  const el = document.createElement("div");
  document.body.appendChild(el);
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
    content: texDoc(),
  });
  editors.push(ed);
  ed.view.dom.setAttribute("data-editable", "true");
  return { ed: ed as unknown as TiptapEditor, editableRef };
}

function podAttrs(ed: TiptapEditor): { code: string; parTitle: string | null } {
  let out = { code: "", parTitle: null as string | null };
  ed.state.doc.descendants((n) => {
    if (n.type.name === "texBlock" && n.attrs.uuid === UUID) {
      out = { code: n.attrs.code, parTitle: n.attrs.parTitle };
      return false;
    }
    return true;
  });
  return out;
}

function renderFloat() {
  const main = buildMain();
  const view = render(
    <SourcePodFloatBody
      cardKey={`textobject:texBlock:${UUID}`}
      id={UUID}
      editorRef={{ current: { getEditor: () => main.ed } as unknown as EditorHandle }}
      cardContext={false}
      setHeaderLabel={() => {}}
      config={{ kind: "texBlock", sourceAttr: "code", chipLabel: ".tex" }}
    />,
  );
  return { ...main, view };
}

/** Shut main the way a pen handoff does: the enforcer drops, the declarative
 *  attribute flips, and the float's MutationObserver hears it. */
async function shutMain(ed: TiptapEditor, editableRef: { current: boolean }) {
  editableRef.current = false;
  await act(async () => {
    ed.view.dom.setAttribute("data-editable", "false");
    await Promise.resolve();
  });
}

function foreignCodeEdit(ed: TiptapEditor, code: string) {
  let pos = -1;
  ed.state.doc.descendants((n, p) => {
    if (n.type.name === "texBlock" && n.attrs.uuid === UUID) {
      pos = p;
      return false;
    }
    return true;
  });
  act(() => {
    ed.view.dispatch(ed.state.tr.setNodeAttribute(pos, "code", code));
  });
}

const bannerShown = (c: HTMLElement) => c.textContent?.includes(MAIN_REFUSED_WRITE_REASON);

describe("source-pod float — a write main cannot take is a refusal (task 1700)", () => {
  it("a code change racing a shut gate raises the banner and puts main's bytes back", async () => {
    const { ed, editableRef, view } = renderFloat();
    const raced = lastCm().onChange!; // the handler bound while still editable
    await shutMain(ed, editableRef);
    const mountsBefore = cmMountCount;
    act(() => raced("A typed during the handoff"));
    expect(podAttrs(ed).code).toBe("A");
    expect(bannerShown(view.container)).toBe(true);
    // The float shows main's bytes — and CodeMirror was re-mounted to them,
    // since its own value effect cannot see a same-batch revert.
    expect(lastCm().value).toBe("A");
    expect(cmMountCount).toBe(mountsBefore + 1);
  });

  it("a title commit main drops raises the banner and reverts the title", () => {
    const { ed, editableRef, view } = renderFloat();
    fireEvent.click(view.container.querySelector(".par-title-text")!);
    const input = view.container.querySelector(".par-title-input") as HTMLInputElement;
    expect(input).not.toBeNull();
    editableRef.current = false; // the enforcer drops; the gate has not heard yet
    fireEvent.change(input, { target: { value: "Never saved" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(podAttrs(ed).parTitle).toBe("Main title");
    expect(bannerShown(view.container)).toBe(true);
    expect(view.container.textContent).toContain("Main title");
    expect(view.container.textContent).not.toContain("Never saved");
  });

  it("the banner clears when main and the float agree again", () => {
    const { ed, editableRef, view } = renderFloat();
    // The enforcer drops the write (the door measures it as refused) — the
    // path the pre-1700 body already bannered, so this leg isolates the
    // CONVERGENCE half.
    editableRef.current = false;
    act(() => lastCm().onChange!("dropped"));
    expect(bannerShown(view.container)).toBe(true);
    // The pen comes back and a partner's edit lands: main → float re-read.
    editableRef.current = true;
    foreignCodeEdit(ed, "partner wrote this");
    expect(lastCm().value).toBe("partner wrote this");
    expect(bannerShown(view.container)).toBe(false);
  });
});
