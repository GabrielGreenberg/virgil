/**
 * Task 1780 — the layout-orphan sweep in `syncSkillBundle`.
 *
 * The stale-file prune maps the PREVIOUS stamp through the CURRENT
 * `diskPathFor`, so a copy an OLDER layout wrote — the flat
 * `.virgil/scripts/X.py`, from before the `<subsystem>/` segment — was
 * unreachable and lived forever. The sync now removes a flat copy whose name
 * the current bundle ships, and keeps anything it does not own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncSkillBundle } from "../skill-sync";

class MemFile {
  readonly kind = "file" as const;
  constructor(
    readonly name: string,
    public data: string,
  ) {}
  async getFile() {
    return new Blob([this.data]);
  }
  async createWritable() {
    let buf = "";
    return {
      write: async (d: Blob | string) => {
        buf += typeof d === "string" ? d : await d.text();
      },
      close: async () => {
        this.data = buf;
      },
    };
  }
}

class MemDir {
  readonly kind = "directory" as const;
  readonly children = new Map<string, MemFile | MemDir>();
  constructor(readonly name: string) {}
  private notFound(n: string): never {
    const e = new Error(`${n} not found`);
    e.name = "NotFoundError";
    throw e;
  }
  async getDirectoryHandle(n: string, opts?: { create?: boolean }) {
    const c = this.children.get(n);
    if (c?.kind === "directory") return c;
    if (c) {
      const e = new Error(`${n} is a file`);
      e.name = "TypeMismatchError";
      throw e;
    }
    if (!opts?.create) this.notFound(n);
    const d = new MemDir(n);
    this.children.set(n, d);
    return d;
  }
  async getFileHandle(n: string, opts?: { create?: boolean }) {
    const c = this.children.get(n);
    if (c?.kind === "file") return c;
    if (c) {
      const e = new Error(`${n} is a directory`);
      e.name = "TypeMismatchError";
      throw e;
    }
    if (!opts?.create) this.notFound(n);
    const f = new MemFile(n, "");
    this.children.set(n, f);
    return f;
  }
  async removeEntry(n: string) {
    if (!this.children.has(n)) this.notFound(n);
    this.children.delete(n);
  }
}

function put(root: MemDir, rel: string, data = rel): void {
  const parts = rel.split("/");
  let cur = root;
  for (const p of parts.slice(0, -1)) {
    let next = cur.children.get(p);
    if (!next) {
      next = new MemDir(p);
      cur.children.set(p, next);
    }
    cur = next as MemDir;
  }
  cur.children.set(parts[parts.length - 1], new MemFile(parts[parts.length - 1], data));
}

function has(root: MemDir, rel: string): boolean {
  let cur: MemDir | MemFile | undefined = root;
  for (const p of rel.split("/")) {
    if (!cur || cur.kind !== "directory") return false;
    cur = cur.children.get(p);
  }
  return cur !== undefined;
}

const META = {
  version: "2.0.0",
  generatedAt: "2026-12-11T00:00:00Z",
  sources: [
    { name: "library", version: "1", files: ["scripts/bib_auth.py", "scripts/requirements.txt"] },
    { name: "editor", version: "1", files: ["scripts/apply_response.py"] },
  ],
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).endsWith("/skill-bundle/bundle-manifest.json")) {
        return new Response(JSON.stringify(META));
      }
      return new Response(`# served ${url}`);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("syncSkillBundle — layout-orphan sweep (task 1780)", () => {
  it("removes a flat copy whose name the bundle ships, keeps an unknown flat file", async () => {
    const root = new MemDir("folder");
    put(root, ".virgil/.skill-bundle-version.json", JSON.stringify({ version: "1.0.0", files: [] }));
    put(root, ".virgil/scripts/bib_auth.py", "# stale flat copy");
    put(root, ".virgil/scripts/requirements.txt", "stale");
    put(root, ".virgil/scripts/apply_response.py", "# stale flat copy");
    put(root, ".virgil/scripts/my_tool.py", "# the user's own tool");

    const res = await syncSkillBundle(root as unknown as FileSystemDirectoryHandle);

    expect(res.synced).toBe(true);
    expect(has(root, ".virgil/scripts/bib_auth.py")).toBe(false);
    expect(has(root, ".virgil/scripts/requirements.txt")).toBe(false);
    expect(has(root, ".virgil/scripts/apply_response.py")).toBe(false);
    expect(has(root, ".virgil/scripts/my_tool.py")).toBe(true);
    // the current layout's copies are written
    expect(has(root, ".virgil/scripts/library/bib_auth.py")).toBe(true);
    expect(has(root, ".virgil/scripts/editor/apply_response.py")).toBe(true);
    expect(res.removed).toEqual(
      expect.arrayContaining([
        ".virgil/scripts/bib_auth.py",
        ".virgil/scripts/requirements.txt",
        ".virgil/scripts/apply_response.py",
      ]),
    );
    expect(res.removed).not.toContain(".virgil/scripts/my_tool.py");
  });

  it("a folder with no flat copies syncs cleanly and reports none removed", async () => {
    const root = new MemDir("folder");
    const res = await syncSkillBundle(root as unknown as FileSystemDirectoryHandle);
    expect(res.synced).toBe(true);
    expect(res.removed).toEqual([]);
  });

  it("leaves a DIRECTORY that happens to carry a shipped script's name alone", async () => {
    const root = new MemDir("folder");
    put(root, ".virgil/scripts/bib_auth.py/keep.txt", "odd but not ours");
    const res = await syncSkillBundle(root as unknown as FileSystemDirectoryHandle);
    expect(res.synced).toBe(true);
    expect(has(root, ".virgil/scripts/bib_auth.py/keep.txt")).toBe(true);
    expect(res.removed).toEqual([]);
  });
});
