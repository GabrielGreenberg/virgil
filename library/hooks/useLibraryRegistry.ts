"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getLibraryHandle, queryReadWritePermission } from "@library/lib/library-folder";
import { sameLibraryFolder } from "@library/lib/folder-identity";
import { useDiskLibraries } from "@library/hooks/useDiskLibraries";
import {
  CENTRAL_LIBRARY_ID,
  REGISTRY_CHANGED_EVENT,
  type Library,
} from "@library/lib/library-store";

const CENTRAL_LIBRARY: Library = {
  id: CENTRAL_LIBRARY_ID,
  label: "Central Library",
  createdAt: 0,
  kind: "central",
};

/**
 * Read-only subscription to the shared library registry. Used by
 * consumers OUTSIDE the library subsystem (e.g. EditorLayout's outer
 * tab strip) to look up library labels by id without owning a full
 * `useLibraryTabs` instance.
 *
 * Post disk-resident-libraries refactor (May 2026): custom libraries
 * live at `<root>/.virgil/libraries/<slug>.json`. This hook fetches
 * the FSA handle internally, then delegates to `useDiskLibraries` for
 * the actual read + cross-window sync. The result is the same
 * `Map<id, Library>` shape the previous localStorage-backed
 * implementation returned, including Central. Paper and project libs
 * are NOT included here — only callers that own panel-tab state
 * (i.e. `useLibraryTabs`) can derive those, and outside-the-library
 * consumers don't need them anyway.
 */
export function useLibraryRegistry(): Map<string, Library> {
  const [handle, setHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const handleRef = useRef(handle);
  handleRef.current = handle;

  // Fetch the stored FSA handle on mount. Re-fetch on
  // REGISTRY_CHANGED_EVENT in case the user picked a different folder
  // mid-session (the picker dispatches the event on every successful
  // pick via the disk-libraries hook's fan-out).
  //
  // Task 1841: fetches overlap (focus + REGISTRY_CHANGED fire together), so
  // each is SEQUENCED — only the latest may commit, an older one landing
  // last can't resurrect a superseded folder. And every IndexedDB read
  // yields a fresh structured-clone handle: when it names the folder we
  // already hold, the held object is kept, so useDiskLibraries (keyed on
  // the handle) doesn't re-run a full reload on every window focus.
  useEffect(() => {
    let cancelled = false;
    let seq = 0;
    const fetchHandle = async () => {
      const mine = ++seq;
      const live = () => !cancelled && mine === seq;
      let next: FileSystemDirectoryHandle | null = null;
      try {
        const h = await getLibraryHandle();
        if (h && (await queryReadWritePermission(h)) === "granted") next = h;
      } catch {
        next = null;
      }
      if (!live()) return;
      const held = handleRef.current;
      // Same folder → keep the held handle's identity (no state change).
      if (next && held && (await sameLibraryFolder(held, next))) return;
      if (!live()) return;
      setHandle(next);
    };
    void fetchHandle();
    const onChange = () => void fetchHandle();
    window.addEventListener(REGISTRY_CHANGED_EVENT, onChange);
    window.addEventListener("focus", onChange);
    return () => {
      cancelled = true;
      window.removeEventListener(REGISTRY_CHANGED_EVENT, onChange);
      window.removeEventListener("focus", onChange);
    };
  }, []);

  const disk = useDiskLibraries(handle);

  return useMemo(() => {
    const m = new Map<string, Library>();
    m.set(CENTRAL_LIBRARY.id, CENTRAL_LIBRARY);
    for (const lib of disk.libraries) m.set(lib.id, lib);
    return m;
  }, [disk.libraries]);
}
