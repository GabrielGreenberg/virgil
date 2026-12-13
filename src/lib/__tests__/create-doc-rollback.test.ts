// @vitest-environment jsdom
//
// Task 1462 — creating a paper is all-or-nothing.
//
// A create is several writes (folder → template files → virgil/ → handle slot →
// index row), and both create doors refuse a name that already exists. So a
// create that threw half-way used to strand its own leftovers and the retry
// refused on them. Each door now keeps a ledger of exactly what it made and
// removes exactly that on a throw, rethrowing the original error.
//
// Legs:
//   1. PICKER   — a template write that throws on the last file removes the new
//                 folder; the retry with the same name succeeds.
//   2. INDEX    — an index push that throws deletes the stored handle slot (and
//                 the folder), and the caller still sees the ORIGINAL error.
//   3. IN-FOLDER — only the files this call wrote go; the user's pre-existing
//                 files and a pre-existing virgil/ are untouched; the retry
//                 succeeds.
// Each fails on the pre-1462 doors (no rollback → the retry hits the check).
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/storage", () => ({ isDevStorage: false }));

/** A minimal FSA directory handle: files, subdirs, recursive removeEntry,
 *  and a per-name write-failure switch. */
class FakeDirHandle {
  readonly kind = "directory" as const;
  files = new Map<string, string>();
  dirs = new Map<string, FakeDirHandle>();
  /** File names whose write throws. */
  failWrite = new Set<string>();
  constructor(public readonly name: string) {}

  async isSameEntry(other: unknown): Promise<boolean> {
    return other === this;
  }

  async getDirectoryHandle(
    name: string,
    opts?: { create?: boolean },
  ): Promise<FakeDirHandle> {
    let d = this.dirs.get(name);
    if (!d) {
      if (!opts?.create)
        throw new DOMException(`no dir ${name}`, "NotFoundError");
      d = new FakeDirHandle(name);
      this.dirs.set(name, d);
    }
    return d;
  }

  async getFileHandle(name: string, opts?: { create?: boolean }) {
    if (!this.files.has(name)) {
      if (!opts?.create)
        throw new DOMException(`no file ${name}`, "NotFoundError");
      this.files.set(name, "");
    }
    const self = this;
    return {
      kind: "file" as const,
      name,
      async createWritable() {
        let buf = "";
        return {
          async write(c: string) {
            if (self.failWrite.has(name))
              throw new Error(`disk full writing ${name}`);
            buf += c;
          },
          async close() {
            self.files.set(name, buf);
          },
        };
      },
    };
  }

  async removeEntry(
    name: string,
    opts?: { recursive?: boolean },
  ): Promise<void> {
    if (this.files.delete(name)) return;
    const d = this.dirs.get(name);
    if (!d) throw new DOMException(`no entry ${name}`, "NotFoundError");
    if (!opts?.recursive && (d.files.size || d.dirs.size)) {
      throw new DOMException("not empty", "InvalidModificationError");
    }
    this.dirs.delete(name);
  }

  async *values(): AsyncGenerator<{ kind: string; name: string }> {
    for (const [name] of this.files) yield { kind: "file", name };
    for (const [name] of this.dirs) yield { kind: "directory", name };
  }
}

const handles = new Map<string, unknown>();
const indexDocs: Record<string, unknown>[] & { id: string }[] = [];
const failIndex = { on: false };

vi.mock("@/lib/doc-index", () => ({
  OUTER_PAPER_PREFIX: "paper:",
  OUTER_LIBRARY_PREFIX: "library:",
  OUTER_LIBRARY_ROOT_ID: "library:__root__",
  getDocHandle: vi.fn(async (id: string) => handles.get(id) ?? null),
  setDocHandle: vi.fn(async (id: string, h: unknown) => {
    handles.set(id, h);
  }),
  deleteDocHandle: vi.fn(async (id: string) => {
    handles.delete(id);
  }),
  purgeDoc: vi.fn(async (id: string) => {
    handles.delete(id);
  }),
  readIndex: vi.fn(async () => ({ docs: indexDocs })),
  mutateIndex: vi.fn(
    async (fn: (idx: { docs: { id: string }[] }) => unknown) => {
      if (failIndex.on) throw new Error("index transaction aborted");
      return fn({ docs: indexDocs });
    },
  ),
}));

import {
  createDocFromPicker,
  createDocInFolder,
  planCreateInFolder,
} from "@/lib/storage-fsa";
import {
  DOCUMENT_TEMPLATES,
  DEFAULT_TEMPLATE_ID,
} from "@/lib/document-templates";

const template =
  DOCUMENT_TEMPLATES.find((t) => t.id === DEFAULT_TEMPLATE_ID) ??
  DOCUMENT_TEMPLATES[0]!;
const templateFiles = Object.keys(template.files);

let parent: FakeDirHandle;

beforeEach(() => {
  handles.clear();
  indexDocs.length = 0;
  failIndex.on = false;
  parent = new FakeDirHandle("Papers");
  vi.stubGlobal(
    "showDirectoryPicker",
    vi.fn(async () => parent),
  );
});

describe("create-doc rollback — the PICKER door", () => {
  it("removes its new folder when a template write throws; the retry succeeds", async () => {
    parent.dirs.set("Unrelated", new FakeDirHandle("Unrelated"));
    // Fail the LAST template file (so every earlier one was already written)
    // inside the folder the door creates.
    const orig = parent.getDirectoryHandle.bind(parent);
    parent.getDirectoryHandle = async (n, o) => {
      const d = await orig(n, o);
      if (n === "My Paper")
        d.failWrite.add(templateFiles[templateFiles.length - 1]!);
      return d;
    };
    await expect(createDocFromPicker("My Paper", template.id)).rejects.toThrow(
      /disk full/,
    );
    expect(parent.dirs.has("My Paper")).toBe(false);
    expect(parent.dirs.has("Unrelated")).toBe(true);
    expect(handles.size).toBe(0);
    expect(indexDocs).toHaveLength(0);

    parent.getDirectoryHandle = orig;
    const meta = await createDocFromPicker("My Paper", template.id);
    expect(parent.dirs.get("My Paper")!.files.size).toBe(templateFiles.length);
    expect(indexDocs.map((d) => d.id)).toEqual([meta.id]);
  });

  it("deletes the stored handle slot when the index push throws, rethrowing the original", async () => {
    failIndex.on = true;
    await expect(createDocFromPicker("My Paper", template.id)).rejects.toThrow(
      "index transaction aborted",
    );
    expect(handles.size).toBe(0);
    expect(parent.dirs.has("My Paper")).toBe(false);

    failIndex.on = false;
    await expect(
      createDocFromPicker("My Paper", template.id),
    ).resolves.toBeTruthy();
  });
});

describe("create-doc rollback — the IN-FOLDER door", () => {
  it("removes only the files it wrote; the user's files and virgil/ stay", async () => {
    const folder = new FakeDirHandle("Project");
    folder.files.set("notes.txt", "mine");
    const virgil = new FakeDirHandle("virgil");
    virgil.files.set("prefs.json", "{}");
    folder.dirs.set("virgil", virgil);
    folder.failWrite.add(templateFiles[templateFiles.length - 1]!);
    const h = folder as unknown as FileSystemDirectoryHandle;

    await expect(createDocInFolder(h, "My Paper", template.id, undefined)).rejects.toThrow(
      /disk full/,
    );
    expect([...folder.files.keys()]).toEqual(["notes.txt"]);
    expect(folder.files.get("notes.txt")).toBe("mine");
    expect(folder.dirs.get("virgil")?.files.get("prefs.json")).toBe("{}");
    expect(handles.size).toBe(0);

    folder.failWrite.clear();
    await createDocInFolder(h, "My Paper", template.id, undefined);
    for (const f of templateFiles) expect(folder.files.has(f)).toBe(true);
  });

  it("removes a virgil/ it created itself when the index push throws", async () => {
    const folder = new FakeDirHandle("Project");
    failIndex.on = true;
    await expect(
      createDocInFolder(
        folder as unknown as FileSystemDirectoryHandle,
        "P",
        template.id,
        undefined,
      ),
    ).rejects.toThrow("index transaction aborted");
    expect(folder.files.size).toBe(0);
    expect(folder.dirs.size).toBe(0);
    expect(handles.size).toBe(0);
  });
});

// Task 1776 — "Create new document here" goes through the identity door. A
// paper that already owns the folder + main filename (its .tex moved out) is
// REUSED, never shadowed by a second row addressing one file under two ids.
describe("create-in-folder — the IDENTITY door (task 1776)", () => {
  it("reuses the known paper's id: ONE row for folder/main.tex, state reset, handle re-stored", async () => {
    const { purgeDoc } = await import("@/lib/doc-index");
    const folder = new FakeDirHandle("Project");
    const h = folder as unknown as FileSystemDirectoryHandle;
    // Paper X was registered on this folder; its main .tex has since gone.
    indexDocs.push({
      id: "paperX01",
      name: "Old paper",
      texFilename: template.mainTexFilename,
      folderName: "Project",
      createdAt: "2026-01-01T00:00:00.000Z",
      lastModifiedAt: "2026-01-01T00:00:00.000Z",
      lastAccessedAt: "2026-01-01T00:00:00.000Z",
    });
    handles.set("paperX01", folder);

    const meta = await createDocInFolder(
      h,
      "New paper",
      template.id,
      indexDocs[0] as never,
    );

    expect(meta.id).toBe("paperX01");
    expect(meta.name).toBe("New paper");
    expect(indexDocs).toHaveLength(1);
    expect(indexDocs[0]).toMatchObject({
      id: "paperX01",
      name: "New paper",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(purgeDoc).toHaveBeenCalledWith("paperX01", "reset");
    expect(handles.get("paperX01")).toBe(folder);
    for (const f of templateFiles) expect(folder.files.has(f)).toBe(true);
  });

  it("a same-NAMED but different folder is a different paper — a new id is minted", async () => {
    const other = new FakeDirHandle("Project");
    indexDocs.push({
      id: "paperX01",
      name: "Old paper",
      texFilename: template.mainTexFilename,
      folderName: "Project",
    });
    handles.set("paperX01", other);
    const folder = new FakeDirHandle("Project");
    const meta = await createDocInFolder(
      folder as unknown as FileSystemDirectoryHandle,
      "New paper",
      template.id,
      undefined,
    );
    expect(meta.id).not.toBe("paperX01");
    expect(indexDocs).toHaveLength(2);
    expect(handles.get("paperX01")).toBe(other);
  });

  it("a failed reuse never deletes the known paper's row", async () => {
    const folder = new FakeDirHandle("Project");
    indexDocs.push({
      id: "paperX01",
      name: "Old paper",
      texFilename: template.mainTexFilename,
      folderName: "Project",
    });
    handles.set("paperX01", folder);
    failIndex.on = true;
    await expect(
      createDocInFolder(
        folder as unknown as FileSystemDirectoryHandle,
        "New paper",
        template.id,
        indexDocs[0] as never,
      ),
    ).rejects.toThrow("index transaction aborted");
    expect(indexDocs.map((d) => d.id)).toEqual(["paperX01"]);
    for (const f of templateFiles) expect(folder.files.has(f)).toBe(false);
  });
});

// Task 1800 — the in-folder create is PLANNED before any gate runs: a template
// file already present refuses FIRST (no owner lookup, so the caller never
// reaches its retire gate or closes a tab), and `createDocInFolder` acts only
// on the owner the caller planned (and gated) — never a different one.
describe("create-in-folder — the PRECONDITION door (task 1800)", () => {
  const knownRow = () => ({
    id: "paperX01",
    name: "Old paper",
    texFilename: template.mainTexFilename,
    folderName: "Project",
  });

  it("a folder whose known paper's main .tex is PRESENT refuses — before the owner is even asked", async () => {
    const { getDocHandle } = await import("@/lib/doc-index");
    const folder = new FakeDirHandle("Project");
    folder.files.set(template.mainTexFilename, "\\documentclass{article}");
    indexDocs.push(knownRow());
    handles.set("paperX01", folder);
    vi.mocked(getDocHandle).mockClear();

    const plan = await planCreateInFolder(
      folder as unknown as FileSystemDirectoryHandle,
      template.id,
    );

    expect(plan).toEqual({
      kind: "refused",
      message: expect.stringContaining(template.mainTexFilename),
    });
    // The identity question was never put: refusal precedes it.
    expect(getDocHandle).not.toHaveBeenCalled();
  });

  it("an empty folder owned by a known paper plans that owner", async () => {
    const folder = new FakeDirHandle("Project");
    indexDocs.push(knownRow());
    handles.set("paperX01", folder);
    const plan = await planCreateInFolder(
      folder as unknown as FileSystemDirectoryHandle,
      template.id,
    );
    expect(plan).toMatchObject({ kind: "ready", owner: { id: "paperX01" } });
  });

  it("a planned owner of undefined never purges — a peer's registration meanwhile REFUSES instead", async () => {
    const { purgeDoc } = await import("@/lib/doc-index");
    vi.mocked(purgeDoc).mockClear();
    const folder = new FakeDirHandle("Project");
    // The plan saw no owner; a peer then registered this folder.
    indexDocs.push(knownRow());
    handles.set("paperX01", folder);

    await expect(
      createDocInFolder(
        folder as unknown as FileSystemDirectoryHandle,
        "New paper",
        template.id,
        undefined,
      ),
    ).rejects.toThrow(/Try again/);
    expect(purgeDoc).not.toHaveBeenCalled();
    expect(indexDocs.map((d) => d.id)).toEqual(["paperX01"]);
    for (const f of templateFiles) expect(folder.files.has(f)).toBe(false);
  });

  it("a reuse that throws after the reset purge leaves the row its folder handle", async () => {
    const { setDocHandle } = await import("@/lib/doc-index");
    const folder = new FakeDirHandle("Project");
    indexDocs.push(knownRow());
    handles.set("paperX01", folder);
    vi.mocked(setDocHandle).mockImplementationOnce(async () => {
      throw new Error("idb write failed");
    });

    await expect(
      createDocInFolder(
        folder as unknown as FileSystemDirectoryHandle,
        "New paper",
        template.id,
        indexDocs[0] as never,
      ),
    ).rejects.toThrow("idb write failed");
    expect(handles.get("paperX01")).toBe(folder);
    expect(indexDocs.map((d) => d.id)).toEqual(["paperX01"]);
  });
});
