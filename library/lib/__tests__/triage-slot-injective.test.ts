/**
 * A dropped file's triage request lives in a slot that is an INJECTIVE
 * function of its unsorted filename (task 1838). Before, `_triage-<slug>.json`
 * folded `paper.pdf`/`paper.docx` and `Müller`/`Möller` onto one slot, so the
 * second drop silently overwrote the first file's request; and a busy slot
 * refused the request only AFTER the file was written, so a toast said "not
 * imported" while the file sat in `unsorted/`. The Python half (the claim
 * door refusing a slot that names another file) is pinned in
 * `library/scripts/tests/test_queue_slot_lifecycle.py`; TS == py naming in
 * `queue-slot-parity.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock("../library-storage", () => ({
  SUBDIRS: { queue: ".virgil/queue", unsorted: "unsorted" },
  readTextFile: vi.fn(async (_r: unknown, path: string) => disk.files.get(path)),
  readJsonFile: vi.fn(async (_r: unknown, path: string) => {
    const t = disk.files.get(path);
    return t === undefined ? undefined : JSON.parse(t);
  }),
  writeTextFile: vi.fn(async (_r: unknown, path: string, text: string) => {
    disk.files.set(path, text);
  }),
  writeJsonFile: vi.fn(async (_r: unknown, path: string, value: unknown) => {
    disk.files.set(path, JSON.stringify(value));
  }),
  writeBinaryFile: vi.fn(async (_r: unknown, path: string) => {
    disk.files.set(path, "<bytes>");
  }),
  deleteFile: vi.fn(async (_r: unknown, path: string) => {
    disk.files.delete(path);
  }),
}));

import {
  dropUnsortedSource,
  QueueSlotBusyError,
  triageSlotFilename,
  writeQueueEntry,
  type QueueEntry,
} from "../queue";

/** A root whose `unsorted/` directory answers `getFileHandle` from `disk`. */
function dirFor(prefix: string): FileSystemDirectoryHandle {
  return {
    getDirectoryHandle: async (name: string) => dirFor(`${prefix}${name}/`),
    getFileHandle: async (name: string) => {
      if (!disk.files.has(`${prefix}${name}`)) {
        throw new DOMException("missing", "NotFoundError");
      }
      return {} as FileSystemFileHandle;
    },
  } as unknown as FileSystemDirectoryHandle;
}
const ROOT = dirFor("");
const Q = ".virgil/queue";
const file = (name: string) => new File(["x"], name);
const entryAt = (slot: string) => JSON.parse(disk.files.get(`${Q}/${slot}`)!) as QueueEntry;

beforeEach(() => disk.files.clear());

describe("triage slot is injective over unsorted filenames (task 1838)", () => {
  it.each([
    ["paper.pdf", "paper.docx"],
    ["Müller 2019.pdf", "Möller 2019.pdf"],
    ["z".repeat(90) + "a.pdf", "z".repeat(90) + "b.pdf"],
  ])("two drops %s + %s → two requested entries, each naming its own file", async (a, b) => {
    const ra = await dropUnsortedSource(ROOT, file(a));
    const rb = await dropUnsortedSource(ROOT, file(b));
    expect(ra.queueFilename).not.toBe(rb.queueFilename);
    expect(entryAt(ra.queueFilename)).toMatchObject({ status: "requested", filename: a });
    expect(entryAt(rb.queueFilename)).toMatchObject({ status: "requested", filename: b });
  });

  it("a same-named earlier drop mid-triage pushes the new copy to a fresh name, not a refusal", async () => {
    // paper.pdf was triaged out of unsorted/, but its request is still being worked.
    disk.files.set(
      `${Q}/${triageSlotFilename("paper.pdf")}`,
      JSON.stringify({
        kind: "triage",
        status: "running",
        filename: "paper.pdf",
        startedAt: new Date().toISOString(),
        requestedAt: "x",
        attempts: 0,
      }),
    );
    const r = await dropUnsortedSource(ROOT, file("paper.pdf"));
    expect(r.unsortedFilename).toBe("paper-1.pdf");
    expect(entryAt(r.queueFilename)).toMatchObject({ status: "requested", filename: "paper-1.pdf" });
    expect(entryAt(triageSlotFilename("paper.pdf")).status).toBe("running");
  });

  it("a refusal that still slips through takes the written file back out", async () => {
    const storage = await import("../library-storage");
    // The slot turns busy between the name check and the request write.
    vi.mocked(storage.writeBinaryFile).mockImplementationOnce(async (_r, path) => {
      disk.files.set(path, "<bytes>");
      disk.files.set(
        `${Q}/${triageSlotFilename("late.pdf")}`,
        JSON.stringify({ kind: "triage", status: "running", filename: "late.pdf", startedAt: new Date().toISOString() }),
      );
    });
    await expect(dropUnsortedSource(ROOT, file("late.pdf"))).rejects.toBeInstanceOf(QueueSlotBusyError);
    expect(disk.files.has("unsorted/late.pdf")).toBe(false);
  });

  it("writeQueueEntry for distinct colliding-slug files never overwrites", async () => {
    const base = { kind: "triage" as const, status: "requested" as const, requestedAt: "t", attempts: 0 };
    const sa = await writeQueueEntry(ROOT, { ...base, filename: "a.pdf" });
    const sb = await writeQueueEntry(ROOT, { ...base, filename: "a.docx" });
    expect(sa).not.toBe(sb);
    expect(entryAt(sa).filename).toBe("a.pdf");
    expect(entryAt(sb).filename).toBe("a.docx");
  });
});
