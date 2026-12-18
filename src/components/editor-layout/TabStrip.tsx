"use client";

import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type MouseEvent,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import type { FsaDocMeta, ActivePaneKind } from "@/lib/doc-index";
import {
  OUTER_LIBRARY_PREFIX,
  OUTER_LIBRARY_ROOT_ID,
  OUTER_PAPER_PREFIX,
} from "@/lib/doc-index";
import type { Library } from "@library/lib/library-store";
import { ENTRY_DT_TYPE, LIBRARY_DT_TYPE, PAPER_DT_TYPE } from "@library/lib/dnd-types";
import { addEntryToLibraryGlobal } from "@library/lib/library-store";
import { IconLibrary } from "./panel-icons";
import { CloseIcon } from "@/components/icons/CloseIcon";
import { ActiveBarTab } from "./ActiveBarTab";
import { InlineTabLabel } from "./InlineTabLabel";
import {
  closeNeighbourKeys,
  isKeyboardActivation,
  isKeyboardRenameEnding,
  useTabStripFocusEndings,
} from "./tab-strip-focus-endings";
import { InlineRenameInput } from "@/components/InlineRenameInput";
import { TabPlusMenu } from "../TabPlusMenu";
import { PaperDropIndicator } from "./PaperDropIndicator";
import { FONT_MONO } from "@/lib/font-stacks";
import {
  TAB_LABEL_MAX_PX,
} from "@/components/chrome/folder-tab-geometry";
import {
  OUTER_TAB_FLOOR_MIN_WIDTH,
  TAB_LABEL_ATTRS,
  TAB_STRIP_SCROLLER_STYLE,
  autoScrollForDrag,
  useTabStripScroller,
} from "@/components/chrome/tab-strip-occupancy";
import { iconHint } from "@/components/Hint";
import { dropTargetOutline } from "@/lib/drop-target-style";

export type TabStripProps = {
  /** Open docs (for TabPlusMenu + per-tab render). */
  docs: FsaDocMeta[];
  /** Stable, memoized array of open tab ids for TabPlusMenu. */
  openTabIds: string[];
  /** Render order of all outer tabs (Library root, papers, libraries, docs). */
  outerOrder: string[];
  /** Which outer pane kind is active. */
  activePane: ActivePaneKind;
  /** Active doc id (for the doc-tab folder/inline split). */
  currentDocId: string | null;
  /** Active library-outer id, when activePane === "library-outer". */
  currentLibraryOuterId: string | null;
  /** Active paper citekey, when activePane === "paper". */
  currentPaperCitekey: string | null;
  /** Custom-library registry (label lookup for library outer tabs). */
  libraryRegistry: Map<string, Library>;
  devStorage: boolean;

  // Inline-rename state (doc tabs).
  editingTabId: string | null;
  setEditingTabId: Dispatch<SetStateAction<string | null>>;

  // Strip refs + paper/library drop state.
  tabStripRef: RefObject<HTMLDivElement | null>;
  outerTabRefs: MutableRefObject<Map<string, HTMLElement>>;
  paperDropIndex: number | null;
  setPaperDropIndex: Dispatch<SetStateAction<number | null>>;
  entryDropOuterLibId: string | null;
  setEntryDropOuterLibId: Dispatch<SetStateAction<string | null>>;

  // Stable handlers (all useCallback-stable in useFiles / EditorLayout).
  onActivateDoc: (id: string) => void;
  onCloseDoc: (id: string) => void;
  onActivatePaper: (citekey: string) => void;
  onClosePaper: (citekey: string) => void;
  onActivateLibraryOuter: (libId: string) => void;
  onCloseLibraryOuter: (libId: string) => void;
  onRenameDoc: (id: string, name: string) => void;
  openPaperTab: (citekey: string, atIndex?: number) => void;
  openLibraryOuterTab: (libId: string, atIndex?: number) => void;

  // TabPlusMenu actions.
  onOpenRecent: (id: string) => void;
  /** Forget a recent paper from the "+" menu (task 1102). */
  onRemoveRecent?: (id: string) => void;
  onOpenFolder: () => void;
  onCreateNew: () => void;
  onOpenExample: () => void;
  onResetExample: () => void;
  onOpenNewWindow: () => void;
  /** Whether the bundled example doc can be offered (OPFS + not dev backend). */
  exampleAvailable: boolean;

  // ── Bar occupancy (task 395) ──────────────────────────────────────────
  // The two boxes `useBarOccupancy` measures for the bar's ONE width
  // negotiation (see bar-occupancy.ts). Optional so a bare mount (tests,
  // a future host) renders identically with the rule inert.
  /** Ref callback for the strip's SCROLLER box — the tab row's ASSIGNED
   *  width (the strip minus the pinned "+"). */
  stripMeasureRef?: (el: HTMLElement | null) => void;
  /** Ref callback for the tab ROW — measured for its NATURAL width, which
   *  `tabRowNaturalWidth` recovers from the row even while it is compressed. */
  tabsMeasureRef?: (el: HTMLElement | null) => void;
};

function TabStripImpl(props: TabStripProps) {
  const {
    docs,
    openTabIds,
    outerOrder,
    activePane,
    currentDocId,
    currentLibraryOuterId,
    currentPaperCitekey,
    libraryRegistry,
    devStorage,
    editingTabId,
    setEditingTabId,
    tabStripRef,
    outerTabRefs,
    paperDropIndex,
    setPaperDropIndex,
    entryDropOuterLibId,
    setEntryDropOuterLibId,
    stripMeasureRef,
    tabsMeasureRef,
    onActivateDoc,
    onCloseDoc,
    onActivatePaper,
    onClosePaper,
    onActivateLibraryOuter,
    onCloseLibraryOuter,
    onRenameDoc,
    openPaperTab,
    openLibraryOuterTab,
    onOpenRecent,
    onRemoveRecent,
    onOpenFolder,
    onCreateNew,
    onOpenExample,
    onResetExample,
    onOpenNewWindow,
    exampleAvailable,
  } = props;

  // ONE stable composed ref for the strip's SCROLLER: the scroll hook's own
  // RefObject plus the bar-occupancy measure callback. Deliberately NOT an
  // inline arrow — React detaches and re-attaches an unstable ref callback on
  // every render, and this one's detach DROPS the strip's measurement, so an
  // inline arrow makes an ordinary re-render look like "the tab strip left the
  // bar" and can bounce the occupancy verdict against its own re-renders.
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const scrollerMeasureRef = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el;
      stripMeasureRef?.(el);
    },
    [stripMeasureRef],
  );

  // Which entry of `outerOrder` is the active one — the key the scroll ladder
  // keeps in view. Same vocabulary the render loop below keys `outerTabRefs`
  // by: the Library root by its singleton id, papers/libraries by their
  // prefixed ids, documents by doc id.
  const activeKey =
    activePane === "doc"
      ? currentDocId
      : activePane === "paper"
        ? currentPaperCitekey !== null
          ? OUTER_PAPER_PREFIX + currentPaperCitekey
          : null
        : currentLibraryOuterId === null
          ? null
          : currentLibraryOuterId === OUTER_LIBRARY_ROOT_ID
            ? OUTER_LIBRARY_ROOT_ID
            : OUTER_LIBRARY_PREFIX + currentLibraryOuterId;

  // The scroll half of the occupancy ladder (task 561): active tab kept in
  // view on activation / open / close / resize, vertical wheel → horizontal.
  useTabStripScroller({
    scrollerRef,
    tabRefs: outerTabRefs,
    activeKey,
    tabCount: outerOrder.length,
  });

  // ── Focus endings (task 2026-12-18-1874) ──────────────────────────────
  // ONE rule for where focus goes when a tab gesture ends with focus inside
  // the tab (tab-strip-focus-endings.ts): only on the keyboard's endings, to
  // a tab that still exists, resolved after the close commits. Every close ×
  // below goes through these wrappers; the rename field's ending names its
  // channel.
  const requestFocusReturn = useTabStripFocusEndings(tabStripRef, outerTabRefs);
  const outerOrderRef = useRef(outerOrder);
  useLayoutEffect(() => {
    outerOrderRef.current = outerOrder;
  }, [outerOrder]);
  const noteClose = useCallback(
    (key: string, e: MouseEvent<HTMLElement>) => {
      if (!isKeyboardActivation(e)) return;
      requestFocusReturn({
        gone: key,
        focus: closeNeighbourKeys(outerOrderRef.current, key),
      });
    },
    [requestFocusReturn],
  );
  const closeDocTab = useCallback(
    (id: string, e: MouseEvent<HTMLElement>) => {
      noteClose(id, e);
      onCloseDoc(id);
    },
    [noteClose, onCloseDoc],
  );
  const closePaperTab = useCallback(
    (citekey: string, e: MouseEvent<HTMLElement>) => {
      noteClose(OUTER_PAPER_PREFIX + citekey, e);
      onClosePaper(citekey);
    },
    [noteClose, onClosePaper],
  );
  const closeLibraryTab = useCallback(
    (libId: string, e: MouseEvent<HTMLElement>) => {
      noteClose(OUTER_LIBRARY_PREFIX + libId, e);
      onCloseLibraryOuter(libId);
    },
    [noteClose, onCloseLibraryOuter],
  );

  // F2 on an INACTIVE doc tab: activate it, then open its rename field — the
  // field lives on the active tile, the one place rename has ever rendered.
  const onRenameInactiveDoc = useCallback(
    (id: string) => {
      onActivateDoc(id);
      setEditingTabId(id);
    },
    [onActivateDoc, setEditingTabId],
  );

  // Outer-tab strip render. The active entry is a lozenge (ActiveBarTab); every
  // other entry is a plain InlineTabLabel in the same box.
  const tabNodes: ReactNode[] = [];
  for (const entryId of outerOrder) {
    if (entryId === OUTER_LIBRARY_ROOT_ID) {
      const isActive =
        activePane === "library-outer" &&
        currentLibraryOuterId === OUTER_LIBRARY_ROOT_ID;
      if (isActive) {
        tabNodes.push(
          <div
            key={entryId}
            ref={(el) => {
              if (el) outerTabRefs.current.set(entryId, el);
              else outerTabRefs.current.delete(entryId);
            }}
            className="shrink-0"
          >
            <ActiveBarTab
              title="Library"
              label="Library"
            >
              <IconLibrary />
              <span className="text-sm leading-4">Library</span>
            </ActiveBarTab>
          </div>,
        );
      } else {
        tabNodes.push(
          <div
            key={entryId}
            ref={(el) => {
              if (el) outerTabRefs.current.set(entryId, el);
              else outerTabRefs.current.delete(entryId);
            }}
            // The Library root is the strip's one PINNED tab (Chrome's
            // pinned tabs): it never compresses.
            className="shrink-0"
          >
            <InlineTabLabel
              id={OUTER_LIBRARY_ROOT_ID}
              icon={<IconLibrary />}
              label="Library"
              title="Library"
              onActivate={onActivateLibraryOuter}
            />
          </div>,
        );
      }
      continue;
    }

    if (entryId.startsWith(OUTER_PAPER_PREFIX)) {
      const citekey = entryId.slice(OUTER_PAPER_PREFIX.length);
      const isActive =
        activePane === "paper" && currentPaperCitekey === citekey;
      if (isActive) {
        tabNodes.push(
          <div
            key={entryId}
            ref={(el) => {
              if (el) outerTabRefs.current.set(entryId, el);
              else outerTabRefs.current.delete(entryId);
            }}
            className="shrink-0"
          >
            <ActiveBarTab
              title={citekey}
              label={citekey}
            >
              <span
                {...TAB_LABEL_ATTRS}
                className="text-sm leading-4 truncate min-w-0"
                style={{ fontFamily: FONT_MONO, maxWidth: TAB_LABEL_MAX_PX }}
              >
                {citekey}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closePaperTab(citekey, e);
                }}
                className="topbarbtn topbarbtn-icon"
                {...iconHint({ label: "Close tab" })}
              >
                <CloseIcon size={16} />
              </button>
            </ActiveBarTab>
          </div>,
        );
      } else {
        tabNodes.push(
          <div
            key={entryId}
            ref={(el) => {
              if (el) outerTabRefs.current.set(entryId, el);
              else outerTabRefs.current.delete(entryId);
            }}
            // COMPRESSIBLE (task 561): `shrink` (flex 0 1 auto) down to this
            // tab's fixed chrome plus the shared label floor. Inactive tabs
            // yield first; the active tab is `shrink-0` and resists.
            className="shrink"
            style={{ minWidth: OUTER_TAB_FLOOR_MIN_WIDTH }}
          >
            <InlineTabLabel
              id={citekey}
              label={citekey}
              title={citekey}
              monospace
              onActivate={onActivatePaper}
              onClose={closePaperTab}
            />
          </div>,
        );
      }
      continue;
    }

    if (entryId.startsWith(OUTER_LIBRARY_PREFIX)) {
      const libId = entryId.slice(OUTER_LIBRARY_PREFIX.length);
      const isActive =
        activePane === "library-outer" && currentLibraryOuterId === libId;
      const lib = libraryRegistry.get(libId);
      const label = lib?.label ?? libId;
      // Entry drops are accepted on custom libraries only — Central / Project /
      // paper compute their membership and can't be appended to.
      const acceptsEntryDrop = lib?.kind === "custom";
      const isEntryDropTarget =
        acceptsEntryDrop && entryDropOuterLibId === libId;
      const dropHandlers = {
        onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
          if (!acceptsEntryDrop) return;
          const types = e.dataTransfer.types;
          let hasEntry = false;
          for (let i = 0; i < types.length; i++) {
            if (types[i] === ENTRY_DT_TYPE) { hasEntry = true; break; }
          }
          if (!hasEntry) return;
          e.preventDefault();
          e.stopPropagation(); // beat the strip-level paper-tab handler
          e.dataTransfer.dropEffect = "copy";
          if (entryDropOuterLibId !== libId) setEntryDropOuterLibId(libId);
        },
        onDragLeave: (e: React.DragEvent<HTMLDivElement>) => {
          const next = e.relatedTarget as Node | null;
          if (next && (e.currentTarget as HTMLElement).contains(next)) return;
          if (entryDropOuterLibId === libId) setEntryDropOuterLibId(null);
        },
        onDrop: (e: React.DragEvent<HTMLDivElement>) => {
          if (!acceptsEntryDrop) return;
          const entryKey = e.dataTransfer.getData(ENTRY_DT_TYPE);
          if (!entryKey) return;
          e.preventDefault();
          e.stopPropagation();
          setEntryDropOuterLibId(null);
          addEntryToLibraryGlobal(libId, entryKey);
        },
      };
      const dropStyle = {
        borderRadius: isEntryDropTarget ? "var(--pod-radius)" : undefined,
        ...dropTargetOutline(isEntryDropTarget),
      };
      if (isActive) {
        tabNodes.push(
          <div
            key={entryId}
            ref={(el) => {
              if (el) outerTabRefs.current.set(entryId, el);
              else outerTabRefs.current.delete(entryId);
            }}
            className="shrink-0"
            {...dropHandlers}
            style={dropStyle}
          >
            <ActiveBarTab
              title={label}
              label={label}
            >
              <IconLibrary />
              <span
                {...TAB_LABEL_ATTRS}
                className="text-sm leading-4 truncate min-w-0"
                style={{ maxWidth: TAB_LABEL_MAX_PX }}
              >
                {label}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeLibraryTab(libId, e);
                }}
                className="topbarbtn topbarbtn-icon"
                {...iconHint({ label: "Close tab" })}
              >
                <CloseIcon size={16} />
              </button>
            </ActiveBarTab>
          </div>,
        );
      } else {
        tabNodes.push(
          <div
            key={entryId}
            ref={(el) => {
              if (el) outerTabRefs.current.set(entryId, el);
              else outerTabRefs.current.delete(entryId);
            }}
            className="shrink"
            {...dropHandlers}
            style={{ ...dropStyle, minWidth: OUTER_TAB_FLOOR_MIN_WIDTH }}
          >
            <InlineTabLabel
              id={libId}
              icon={<IconLibrary />}
              label={label}
              title={label}
              onActivate={onActivateLibraryOuter}
              onClose={closeLibraryTab}
            />
          </div>,
        );
      }
      continue;
    }

    const doc = docs.find((d) => d.id === entryId);
    if (!doc) continue;
    const isCurrentDoc = doc.id === currentDocId;
    const isDocPaneActive = isCurrentDoc && activePane === "doc";
    const composedDefault = `${doc.folderName}: ${doc.texFilename}`;
    const displayName =
      doc.name && doc.name !== doc.folderName ? doc.name : composedDefault;
    if (isDocPaneActive) {
      const isEditing = editingTabId === doc.id;
      tabNodes.push(
        <div
          key={doc.id}
          ref={(el) => {
            if (el) outerTabRefs.current.set(doc.id, el);
            else outerTabRefs.current.delete(doc.id);
          }}
          className="shrink-0"
        >
          <ActiveBarTab
            title={displayName}
            label={displayName}
            // The keyboard door to the same rename the label's double-click
            // opens (task 2026-12-08-1732).
            onRename={() => setEditingTabId(doc.id)}
          >
            {isEditing ? (
              <InlineRenameInput
                initialValue={displayName}
                fit="content"
                minChars={8}
                aria-label="Document name"
                onRename={(next) => onRenameDoc(doc.id, next)}
                onClose={(ending) => {
                  // Enter/Escape return focus to the tile the rename began
                  // on; a blur ending leaves it where the user sent it.
                  if (isKeyboardRenameEnding(ending)) {
                    requestFocusReturn({ focus: [doc.id] });
                  }
                  setEditingTabId(null);
                }}
                // The same cap the label it replaces carries: `size` grows the
                // input with the typed name, and past the strip's clip the
                // user would be typing blind with no scroll to follow them.
                style={{
                  maxWidth: TAB_LABEL_MAX_PX,
                  minWidth: 0,
                  borderBottom: "1px solid var(--ink-muted)",
                }}
              />
            ) : (
              <span
                {...TAB_LABEL_ATTRS}
                className="text-sm leading-4 truncate min-w-0"
                // The bar-wide label cap (task 395). `max-width` clamps the
                // span's max-content CONTRIBUTION, so the tab's
                // `calc-size(max-content, …)` width follows it — an active tab
                // with a long composed name can no longer grow without bound
                // and push the tab row across the status cluster. Same value
                // the inline (inactive) twin has always used.
                style={{ maxWidth: TAB_LABEL_MAX_PX }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditingTabId(doc.id);
                }}
              >
                {displayName}
              </span>
            )}
            <button
              onClick={(e) => { e.stopPropagation(); closeDocTab(doc.id, e); }}
              className="topbarbtn topbarbtn-icon"
              {...iconHint({ label: "Close tab" })}
            >
              <CloseIcon size={16} />
            </button>
          </ActiveBarTab>
        </div>,
      );
    } else {
      tabNodes.push(
        <div
          key={doc.id}
          ref={(el) => {
            if (el) outerTabRefs.current.set(doc.id, el);
            else outerTabRefs.current.delete(doc.id);
          }}
          className="shrink"
          style={{ minWidth: OUTER_TAB_FLOOR_MIN_WIDTH }}
        >
          <InlineTabLabel
            id={doc.id}
            label={displayName}
            title={displayName}
            onActivate={onActivateDoc}
            onClose={closeDocTab}
            onRename={onRenameInactiveDoc}
          />
        </div>,
      );
    }
  }

  return (
    <div
      ref={tabStripRef}
      className="flex items-end flex-1 min-w-0 gap-0.5 pl-2 self-stretch relative"
      // ── The bar's structural FLOOR, and the occupancy ladder under it ──
      // (task 395, renegotiated by 561.) The tabs are TIER 2 of the bar's
      // ladder (bar-occupancy.ts): when they and the collapsible tools cannot
      // both fit, the tools yield FIRST. When the tabs still do not fit after
      // that, this strip degrades in a stated order rather than clipping —
      // tab-strip-occupancy.ts, shared with the Library's inner strip:
      // COMPRESS (inactive tabs share the width and ellipsize to a floor; the
      // active tab resists) → SCROLL (the SCROLLER below is `overflow-x: auto`
      // with a hidden scrollbar, and the active tab is always nudged into
      // view). The floor is still structural: a scroll container clips, so
      // the tab row can never paint over the status cluster's protected
      // data-integrity badges, whatever the rule decides — and this ROOT
      // never overflows (its only flex children are the pinned "+" and the
      // `min-w-0 flex-1` scroller), so it needs no clip of its own. It stays
      // `position: relative` because the drop indicator is positioned
      // against it (see below).
      onDragOver={(e) => {
        const types = e.dataTransfer.types;
        let acceptable = false;
        for (let i = 0; i < types.length; i++) {
          if (types[i] === PAPER_DT_TYPE || types[i] === LIBRARY_DT_TYPE) {
            acceptable = true;
            break;
          }
        }
        if (!acceptable) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        // Insertion index = first outer-tab whose midpoint is right of cursor.
        // Viewport rects, so this is correct at any scrollLeft.
        let idx = outerOrder.length;
        for (let i = 0; i < outerOrder.length; i++) {
          const el = outerTabRefs.current.get(outerOrder[i]);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (e.clientX < r.left + r.width / 2) { idx = i; break; }
        }
        if (paperDropIndex !== idx) setPaperDropIndex(idx);
        // Edge-zone auto-scroll (after the reads above, so the write never
        // sits between two of the gesture's own rect reads).
        if (scrollerRef.current) autoScrollForDrag(scrollerRef.current, e.clientX);
      }}
      onDragLeave={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && tabStripRef.current?.contains(next)) return;
        setPaperDropIndex(null);
      }}
      onDrop={(e) => {
        const citekey = e.dataTransfer.getData(PAPER_DT_TYPE);
        const libId = e.dataTransfer.getData(LIBRARY_DT_TYPE);
        if (!citekey && !libId) return;
        e.preventDefault();
        const dropIdx = paperDropIndex ?? outerOrder.length;
        setPaperDropIndex(null);
        if (citekey) {
          // Paper tearout (move): close the donor inner tab first so the paper
          // exists in only one place. We defer activating the new outer paper
          // tab to the next macrotask so React processes the inner-tab close +
          // persist BEFORE switching activePane to "paper".
          window.dispatchEvent(
            new CustomEvent("virgil-library-close-paper-tab", {
              detail: { citekey },
            }),
          );
          setTimeout(() => openPaperTab(citekey, dropIdx), 0);
          return;
        }
        // Library copy: donor inner tab stays put. Just spawn the outer tab
        // synchronously and activate it.
        openLibraryOuterTab(libId, dropIdx);
      }}
    >
      {/* The "+" is an ACTION, not a tab: it stays PINNED outside the
          scroller, so a crowded strip can never scroll it out of reach. */}
      <TabPlusMenu
        docs={docs}
        openTabIds={openTabIds}
        currentDocId={currentDocId}
        onOpenRecent={onOpenRecent}
        onRemoveRecent={onRemoveRecent}
        onOpenFolder={onOpenFolder}
        onCreateNew={onCreateNew}
        onOpenExample={onOpenExample}
        onResetExample={onResetExample}
        onOpenNewWindow={onOpenNewWindow}
        devStorage={devStorage}
        exampleAvailable={exampleAvailable}
      />
      {/* The SCROLLER (task 561): the tab row's ASSIGNED box, and the one the
          occupancy rule measures as `tabStripPx`. `overflow-x: auto` with the
          scrollbar hidden; `overflow-y` stated `hidden` explicitly (per CSS
          Overflow 3 an unstated `visible` axis would be coerced to `auto`).
          `self-stretch` fills the bar height, so the row's bottom sits on the seam. */}
      <div
        ref={scrollerMeasureRef}
        data-bar-occupant="tab-strip"
        className="flex items-end flex-1 min-w-0 self-stretch"
        style={TAB_STRIP_SCROLLER_STYLE}
      >
        {/* The tab ROW. `width: max-content` capped at the scroller's width
            (`max-width: 100%`, `min-w-0`): ROOMY, its box IS the tabs'
            natural width; CROWDED, it sits at the scroller's width and its
            flexible children compress — inactive wrappers `shrink`, the
            active one `shrink-0` — and past their floors the tabs overflow it
            into the scroller's scroll range. The occupancy rule recovers the
            NATURAL width from this element in every regime
            (`tabRowNaturalWidth`, tab-strip-occupancy.ts) — never the
            compressed box, which would make the tools decompress the tabs by
            expanding and oscillate (bar-occupancy.ts). It adds no layout of
            its own: `pb` lifts every tab onto the bar's one seam line, level with the
            "+" and the StatusCluster, and an active tab and an inactive one are
            the same 24px box. */}
        <div
          ref={tabsMeasureRef}
          data-bar-occupant="tabs"
          className="flex items-end gap-1 min-w-0 px-px pb-[var(--bar-seam-lift)]"
          style={{ width: "max-content", maxWidth: "100%" }}
        >
          {tabNodes}
        </div>
      </div>
      {paperDropIndex !== null && (
        /* Live geometry read by design: the drop indicator measures the strip +
           tab rects at paint time, and this branch only renders while a drag is
           active (paperDropIndex != null). Reading the refs during render is the
           intended behaviour (carried over verbatim from the inline original) —
           the rule flags it as a false positive here. It is a child of this
           NON-scrolling root, clamped to the scroller's visible span, so it is
           visible for a drop past the scrolled-out boundary too. */
        /* eslint-disable react-hooks/refs */
        <PaperDropIndicator
          stripEl={tabStripRef.current}
          scrollerEl={scrollerRef.current}
          tabRefs={outerTabRefs.current}
          order={outerOrder}
          index={paperDropIndex}
        />
        /* eslint-enable react-hooks/refs */
      )}
      {/* (Retired, task 395.) A comment here described a "zero-width sentinel"
          marking the end of the bar's left content, read as the left clamp of
          the floating MenuBar's home position. There was never an element:
          the pod that read a clamp was retired when the MenuBar moved into the
          pod chrome header (93b286c0) and its `menuLocation` pref was deleted
          as dead (bab3a399), and the prose outlived the mechanism. What holds
          the "tabs and tools never overlap" invariant now is the pair above —
          the measured occupancy rule in bar-occupancy.ts and the scroller's
          own clip — both of which are code. */}
    </div>
  );
}

export const TabStrip = memo(TabStripImpl);
