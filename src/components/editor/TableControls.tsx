import { useEffect, useState, useCallback, useRef } from "react";
import type { Editor as TiptapEditor } from "@tiptap/react";

interface TableControlsProps {
  editor: TiptapEditor | null;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
}

interface TableRect {
  top: number;
  left: number;
  width: number;
  height: number;
  containerWidth: number;
}

const ACTION_BAR_WIDTH = 285;
const RIGHT_HANDLE_WIDTH = 20;

export function TableControls({
  editor,
  scrollContainerRef,
}: TableControlsProps) {
  const [rect, setRect] = useState<TableRect | null>(null);
  const activeTableRef = useRef<HTMLTableElement | null>(null);

  const measureTable = useCallback(() => {
    if (!editor || !editor.isActive("table")) {
      activeTableRef.current = null;
      setRect(null);
      return;
    }

    try {
      const { from } = editor.state.selection;
      const domPos = editor.view.domAtPos(from);
      const el =
        domPos.node.nodeType === Node.ELEMENT_NODE
          ? (domPos.node as HTMLElement)
          : domPos.node.parentElement;
      const tableEl = el?.closest("table") as HTMLTableElement | null;
      const container = scrollContainerRef.current;
      if (!tableEl || !container) {
        activeTableRef.current = null;
        setRect(null);
        return;
      }

      activeTableRef.current = tableEl;
      const tableBounds = tableEl.getBoundingClientRect();
      const containerBounds = container.getBoundingClientRect();

      setRect({
        top: tableBounds.top - containerBounds.top + container.scrollTop,
        left: tableBounds.left - containerBounds.left + container.scrollLeft,
        width: tableBounds.width,
        height: tableBounds.height,
        containerWidth: container.clientWidth,
      });
    } catch {
      activeTableRef.current = null;
      setRect(null);
    }
  }, [editor, scrollContainerRef]);

  useEffect(() => {
    if (!editor) return;

    const container = scrollContainerRef.current;
    const update = () => requestAnimationFrame(measureTable);

    editor.on("selectionUpdate", update);
    editor.on("transaction", update);
    window.addEventListener("resize", update);
    container?.addEventListener("scroll", update, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(update);
      if (container) resizeObserver.observe(container);
      if (activeTableRef.current) resizeObserver.observe(activeTableRef.current);
    }

    // Initial measurement in case selection is already inside a table
    update();

    return () => {
      editor.off("selectionUpdate", update);
      editor.off("transaction", update);
      window.removeEventListener("resize", update);
      container?.removeEventListener("scroll", update);
      resizeObserver?.disconnect();
    };
  }, [editor, measureTable, scrollContainerRef]);

  // Also observe the currently active table element when it changes
  useEffect(() => {
    const tableEl = activeTableRef.current;
    if (!tableEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => requestAnimationFrame(measureTable));
    ro.observe(tableEl);
    return () => ro.disconnect();
  }, [rect?.top, rect?.left, measureTable]);

  // Insert a new column at the true right edge of the table (last cell of first row)
  const handleAddColumnAtEnd = useCallback(() => {
    if (!editor) return;
    const { state } = editor;
    const { $from } = state.selection;
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type.name === "table" && node.childCount > 0) {
        const tableStart = $from.start(d);
        const firstRow = node.child(0);
        if (firstRow.childCount > 0) {
          let cellPos = tableStart + 1; // inside first row
          for (let c = 0; c < firstRow.childCount - 1; c++) {
            cellPos += firstRow.child(c).nodeSize;
          }
          // Position inside the last cell of the first row
          const targetPos = Math.min(cellPos + 2, state.doc.content.size);
          editor.chain().focus().setTextSelection(targetPos).addColumnAfter().run();
          return;
        }
      }
    }
    editor.chain().focus().addColumnAfter().run();
  }, [editor]);

  // Insert a new row at the true bottom edge of the table (first cell of last row)
  const handleAddRowAtEnd = useCallback(() => {
    if (!editor) return;
    const { state } = editor;
    const { $from } = state.selection;
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type.name === "table" && node.childCount > 0) {
        const tableStart = $from.start(d);
        let rowPos = tableStart;
        for (let r = 0; r < node.childCount - 1; r++) {
          rowPos += node.child(r).nodeSize;
        }
        // Position inside the first cell of the last row
        const targetPos = Math.min(rowPos + 3, state.doc.content.size);
        editor.chain().focus().setTextSelection(targetPos).addRowAfter().run();
        return;
      }
    }
    editor.chain().focus().addRowAfter().run();
  }, [editor]);

  if (!editor || !editor.isEditable || !rect) return null;

  const pillBtn =
    "px-1.5 py-0.5 rounded text-[11px] font-medium text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer whitespace-nowrap";

  // Keep action bar cleanly above table without overlapping preceding text or clipping right edge
  const actionBarTop = rect.top >= 38 ? rect.top - 32 : rect.top + 4;
  const actionBarLeft = Math.max(
    8,
    Math.min(rect.left, Math.max(8, rect.containerWidth - ACTION_BAR_WIDTH - 12)),
  );
  // Keep right-edge "+" button inside scroll container width
  const rightHandleLeft = Math.min(
    rect.left + rect.width + 6,
    Math.max(8, rect.containerWidth - RIGHT_HANDLE_WIDTH - 6),
  );
  const showRightHandle = rect.left + rect.width + 4 < rect.containerWidth;

  return (
    <div
      contentEditable={false}
      onMouseDown={(e) => e.preventDefault()}
      className="alderpad-block-remove pointer-events-none select-none"
    >
      {/* Compact table action bar */}
      <div
        style={{
          position: "absolute",
          top: `${actionBarTop}px`,
          left: `${actionBarLeft}px`,
        }}
        className="pointer-events-auto z-20 flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-bg/95 backdrop-blur-xs border border-border shadow-sm"
      >
        <button
          type="button"
          className={pillBtn}
          onClick={() => editor.chain().focus().addRowAfter().run()}
          title="Insert row below current cell"
        >
          + Row
        </button>
        <button
          type="button"
          className={pillBtn}
          onClick={() => editor.chain().focus().deleteRow().run()}
          title="Delete current row"
        >
          − Row
        </button>
        <div className="w-px h-3 bg-border mx-0.5" />
        <button
          type="button"
          className={pillBtn}
          onClick={() => editor.chain().focus().addColumnAfter().run()}
          title="Insert column after current cell"
        >
          + Col
        </button>
        <button
          type="button"
          className={pillBtn}
          onClick={() => editor.chain().focus().deleteColumn().run()}
          title="Delete current column"
        >
          − Col
        </button>
        <div className="w-px h-3 bg-border mx-0.5" />
        <button
          type="button"
          className="px-1.5 py-0.5 rounded text-[11px] font-medium text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
          onClick={() => editor.chain().focus().deleteTable().run()}
          title="Delete table"
        >
          Delete
        </button>
      </div>

      {/* Right-edge quick "+ Add Column at End" handle */}
      {showRightHandle && (
        <button
          type="button"
          onClick={handleAddColumnAtEnd}
          title="Add column at end of table"
          aria-label="Add column at end of table"
          style={{
            position: "absolute",
            top: `${rect.top}px`,
            left: `${rightHandleLeft}px`,
            height: `${rect.height}px`,
          }}
          className="pointer-events-auto z-10 w-5 rounded border border-border bg-bg-secondary/85 hover:bg-bg-emphasis text-text-muted hover:text-text flex items-center justify-center text-xs font-semibold transition-colors cursor-pointer"
        >
          +
        </button>
      )}

      {/* Bottom-edge quick "+ Add Row at End" handle */}
      <button
        type="button"
        onClick={handleAddRowAtEnd}
        title="Add row at bottom of table"
        aria-label="Add row at bottom of table"
        style={{
          position: "absolute",
          top: `${rect.top + rect.height + 6}px`,
          left: `${rect.left}px`,
          width: `${rect.width}px`,
        }}
        className="pointer-events-auto z-10 h-5 rounded border border-border bg-bg-secondary/85 hover:bg-bg-emphasis text-text-muted hover:text-text flex items-center justify-center text-xs font-semibold transition-colors cursor-pointer"
      >
        +
      </button>
    </div>
  );
}
