import { useEffect } from "react";
import { claimPaperDrop, deliverDroppedHandles } from "@/lib/os-file-open";

/**
 * Drop a `.tex` file or a paper folder from Finder onto a Virgil window to
 * open it. Mounted once, by the app shell.
 *
 * - The `drop` listener is window-level and CAPTURE-phase, so a paper drop
 *   is claimed before ProseMirror (which would otherwise try to paste it)
 *   or any panel sees it. Anything that isn't a paper is left alone, and a
 *   FOLDER dropped on the Library pane stays the Library's.
 * - The bubble-phase `dragover`/`drop` pair accepts any file drag nobody
 *   else took, so a stray file dropped on the window is ignored instead of
 *   the browser navigating away from the app to show it.
 */
export function usePaperDrop(): void {
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");

    const onDropCapture = (e: DragEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const inLibrary = !!target?.closest("[data-library-pane-fill]");
      const claim = claimPaperDrop(e.dataTransfer, { allowFolders: !inLibrary });
      if (!claim) return;
      e.preventDefault();
      e.stopPropagation();
      void claim.then(deliverDroppedHandles);
    };
    const onDragOver = (e: DragEvent) => {
      if (e.defaultPrevented || !hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (e: DragEvent) => {
      if (!e.defaultPrevented && hasFiles(e)) e.preventDefault();
    };

    window.addEventListener("drop", onDropCapture, true);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("drop", onDropCapture, true);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);
}
