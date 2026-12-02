// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetOsFileOpenForTests,
  claimPaperDrop,
  deliverDroppedHandles,
  installLaunchQueueConsumer,
  subscribeOsFileOpens,
  type OsOpenHandle,
} from "@/lib/os-file-open";

const file = (name: string) => ({ kind: "file", name }) as unknown as OsOpenHandle;
const dir = (name: string) => ({ kind: "directory", name }) as unknown as OsOpenHandle;

function item(handle: OsOpenHandle) {
  return {
    kind: "file",
    webkitGetAsEntry: () => ({
      isFile: handle.kind === "file",
      isDirectory: handle.kind === "directory",
      name: handle.name,
    }),
    getAsFileSystemHandle: vi.fn(() => Promise.resolve(handle)),
  };
}
const dt = (...hs: OsOpenHandle[]) =>
  ({ types: ["Files"], items: hs.map(item) }) as unknown as DataTransfer;

afterEach(() => {
  __resetOsFileOpenForTests();
  delete (window as unknown as { launchQueue?: unknown }).launchQueue;
});

describe("claimPaperDrop", () => {
  it("claims .tex files and folders, ignores other files", async () => {
    const claim = claimPaperDrop(dt(file("paper.tex"), file("x.pdf"), dir("Paper")), {
      allowFolders: true,
    });
    expect(claim).not.toBeNull();
    expect((await claim!).map((h) => h.name)).toEqual(["paper.tex", "Paper"]);
  });

  it("leaves a drop with no paper alone (the Library's PDFs)", () => {
    expect(claimPaperDrop(dt(file("x.pdf")), { allowFolders: true })).toBeNull();
  });

  it("leaves folders to the Library when allowFolders is off", () => {
    expect(claimPaperDrop(dt(dir("Paper")), { allowFolders: false })).toBeNull();
  });

  it("ignores drags that carry no files", () => {
    const d = { types: ["text/plain"], items: [] } as unknown as DataTransfer;
    expect(claimPaperDrop(d, { allowFolders: true })).toBeNull();
  });

  it("requests every handle synchronously, inside the event", () => {
    const d = dt(file("a.tex"), file("b.TEX"));
    claimPaperDrop(d, { allowFolders: true });
    for (const it of d.items as unknown as ReturnType<typeof item>[]) {
      expect(it.getAsFileSystemHandle).toHaveBeenCalledTimes(1);
    }
  });
});

describe("OS open stream", () => {
  it("buffers launches until the app subscribes, then replays them", () => {
    let consumer: ((p: { files: unknown[] }) => void) | null = null;
    (window as unknown as { launchQueue: unknown }).launchQueue = {
      setConsumer: (cb: typeof consumer) => (consumer = cb),
    };
    installLaunchQueueConsumer();
    consumer!({ files: [file("paper.tex"), file("notes.txt")] });

    const got: string[][] = [];
    subscribeOsFileOpens((hs) => got.push(hs.map((h) => h.name)));
    expect(got).toEqual([["paper.tex"]]);

    deliverDroppedHandles([dir("Other")]);
    expect(got).toEqual([["paper.tex"], ["Other"]]);
  });

  it("is a no-op where launchQueue is missing", () => {
    expect(() => installLaunchQueueConsumer()).not.toThrow();
  });
});
