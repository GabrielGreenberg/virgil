/**
 * Library folder IDENTITY (task 1841).
 *
 * A `FileSystemDirectoryHandle` is a VALUE, not an identity: the same folder
 * comes back as a fresh object from every IndexedDB read (a structured
 * clone), and two different folders can be swapped under a hook between one
 * await and the next. Every library hook that carries state across an await —
 * queued manifest writes, a last-confirmed disk base, a one-shot migration
 * flag, a directory listing in flight — must therefore ask the ONE question
 * "is this still the folder my state belongs to?", and must ask it by
 * identity of the directory, never by identity of the JS object.
 *
 * This is that question's one owner. The dev handle has no `isSameEntry`;
 * there is exactly one dev root, so its name decides.
 */
export async function sameLibraryFolder(
  a: FileSystemDirectoryHandle,
  b: FileSystemDirectoryHandle,
): Promise<boolean> {
  if (a === b) return true;
  try {
    if (typeof a.isSameEntry === "function") return await a.isSameEntry(b);
  } catch {
    return false;
  }
  return a.name === b.name;
}
