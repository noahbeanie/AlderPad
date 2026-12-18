import { useCallback, useMemo, useState, useEffect, useRef, memo } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useDroppable, useDndContext } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useNotes } from "../../context/NotesContext";
import { useTheme } from "../../context/ThemeContext";
import type { NoteSortOrder } from "../../types/note";
import {
  buildFolderTree,
  countNotesInFolder,
  getVisibleItems,
  type TreeItem,
} from "../../lib/folderTree";
import { FolderNameDialog } from "./FolderNameDialog";
import { cleanTitle, formatCompactAge, getErrorMessage, joinNotePath } from "../../lib/utils";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronRightIcon,
  ChevronDownIcon,
  AddNoteIcon,
  FolderIcon,
  FolderPlusIcon,
  PencilIcon,
  TrashIcon,
  NoteIcon,
  PinIcon,
  CopyIcon,
  ExternalLinkIcon,
  ArrowUpIcon,
  ArrowUpDownIcon,
  CheckIcon,
  ColumnsIcon,
  PlusIcon,
  MoreHorizontalIcon,
} from "../icons";
import * as notesService from "../../services/notes";
import { saveTemplate } from "../../lib/templates";
import type { FolderNode, NoteMetadata, Settings } from "../../types/note";

const COLLAPSED_FOLDERS_KEY = "alderpad:collapsedFolders";
const COLLAPSED_SECTIONS_KEY = "alderpad:collapsedSections";

const menuContentClass =
  "min-w-44 bg-bg border border-border rounded-lg shadow-lg py-1 z-50";
const menuItemClass =
  "mx-1 px-2.5 py-1.5 text-[13px] text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2 rounded-md";
const menuSeparatorClass = "h-px bg-border my-1";

function loadStringSet(key: string): Set<string> {
  try {
    const saved = localStorage.getItem(key);
    return saved ? new Set(JSON.parse(saved)) : new Set();
  } catch {
    return new Set();
  }
}

function saveStringSet(key: string, values: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify([...values]));
  } catch {
    // Ignore localStorage errors
  }
}

// Collapsible section header
interface SectionHeaderProps {
  label: string;
  isCollapsed: boolean;
  onToggle: () => void;
  action?: React.ReactNode;
}

const SectionHeader = memo(function SectionHeader({
  label,
  isCollapsed,
  onToggle,
  action,
}: SectionHeaderProps) {
  return (
    <div className="group/section flex items-center justify-between px-2 pt-2.5 pb-1 select-none">
      <button
        type="button"
        onClick={onToggle}
        className="flex items-center gap-1 text-[11.5px] font-medium text-text-muted/75 hover:text-text-muted transition-colors cursor-pointer min-w-0"
      >
        <span className="truncate">{label}</span>
        <span
          className={`transition-opacity ${
            isCollapsed
              ? "opacity-80"
              : "opacity-0 group-hover/section:opacity-75"
          }`}
        >
          {isCollapsed ? (
            <ChevronRightIcon className="w-3 h-3 stroke-[2]" />
          ) : (
            <ChevronDownIcon className="w-3 h-3 stroke-[2]" />
          )}
        </span>
      </button>
      {action && (
        <div className="flex items-center gap-0.5">{action}</div>
      )}
    </div>
  );
});

// Spacious single-line pill row for a note
interface FileItemProps {
  note: NoteMetadata;
  depth: number;
  isSelected: boolean;
  isMultiSelected: boolean;
  isPinned: boolean;
  isPinnedShortcut?: boolean;
  idPrefix?: string;
  sortableScope: string;
  orderedIds: string[];
  onNoteClick: (id: string, event: React.MouseEvent) => void;
  onPin: (id: string) => Promise<void>;
  onUnpin: (id: string) => Promise<void>;
  onDuplicate: (id: string) => Promise<void>;
  onRename: (id: string, currentTitle: string) => void;
  onDelete: (id: string) => void;
  onMoveToParent?: (id: string, targetFolder: string) => void;
  focusedItemKey?: string | null;
  nowMs: number;
}

const FileItem = memo(function FileItem({
  note,
  depth,
  isSelected,
  isMultiSelected,
  isPinned,
  isPinnedShortcut = false,
  idPrefix = "",
  sortableScope,
  orderedIds,
  onNoteClick,
  onPin,
  onUnpin,
  onDuplicate,
  onRename,
  onDelete,
  onMoveToParent,
  focusedItemKey,
  nowMs,
}: FileItemProps) {
  const itemRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const handleClick = useCallback(
    (e: React.MouseEvent) => onNoteClick(note.id, e),
    [onNoteClick, note.id],
  );

  // Parent folder for this note (empty string = root)
  const noteParentFolder = useMemo(() => {
    const lastSlash = note.id.lastIndexOf("/");
    return lastSlash > 0 ? note.id.substring(0, lastSlash) : "";
  }, [note.id]);

  const sortableId = `${idPrefix}note:${note.id}`;

  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    transform,
    transition,
    isDragging,
    isOver,
    active,
  } = useSortable({
    id: sortableId,
    data: {
      type: "note",
      id: note.id,
      scope: sortableScope,
      orderedIds,
    },
  });

  useEffect(() => {
    if (isSelected && !isPinnedShortcut) {
      itemRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [isSelected, isPinnedShortcut]);

  const handlePinToggle = useCallback(
    async (e?: React.MouseEvent) => {
      e?.stopPropagation();
      try {
        await (isPinned ? onUnpin(note.id) : onPin(note.id));
      } catch (error) {
        console.error("Failed to pin/unpin note:", error);
        toast.error(
          getErrorMessage(
            error,
            isPinned ? "Failed to unpin note" : "Failed to pin note",
          ),
        );
      }
    },
    [note.id, isPinned, onPin, onUnpin],
  );

  const handleCopyFilepath = useCallback(async () => {
    try {
      const folder = await notesService.getNotesFolder();
      if (folder) {
        await invoke("copy_to_clipboard", { text: joinNotePath(folder, note.id) });
        toast.success("Path copied to clipboard");
      }
    } catch (error) {
      console.error("Failed to copy filepath:", error);
      toast.error(getErrorMessage(error, "Failed to copy path"));
    }
  }, [note.id]);

  const handleOpenInNewWindow = useCallback(() => {
    void notesService.openNoteInNewWindow(note.id).catch((error) => {
      console.error("Failed to open note in new window:", error);
      toast.error(
        typeof error === "string" ? error : "Failed to open in new window",
      );
    });
  }, [note.id]);

  const handleSaveAsTemplate = useCallback(async () => {
    try {
      const fullNote = await notesService.readNote(note.id);
      const templateName = cleanTitle(note.title) || "Untitled Template";
      const saved = await saveTemplate(templateName, fullNote.content);
      toast.success(`Saved as template "${saved.name}"`);
    } catch (error) {
      console.error("Failed to save as template:", error);
      toast.error(
        typeof error === "string" ? error : "Failed to save as template",
      );
    }
  }, [note.id, note.title]);

  const handleMoveUp = useCallback(() => {
    if (!noteParentFolder || !onMoveToParent) return;
    void Promise.resolve(onMoveToParent(note.id, "")).catch((err) =>
      toast.error(`Failed to remove from folder: ${err?.message || err}`),
    );
  }, [note.id, noteParentFolder, onMoveToParent]);

  const isHighlighted =
    isSelected &&
    !isPinnedShortcut &&
    (!focusedItemKey || focusedItemKey === `note:${note.id}`);
  const isSelectedShortcut = isSelected && isPinnedShortcut;

  const stopDragPropagation = (e: React.PointerEvent | React.MouseEvent) => {
    e.stopPropagation();
  };

  const isValidDropOver =
    isOver &&
    active?.data.current?.type === "note" &&
    (sortableScope !== "__pinned__" ||
      active.data.current.scope === "__pinned__");

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={(el) => {
            setSortableRef(el);
            (itemRef as React.MutableRefObject<HTMLDivElement | null>).current =
              el;
          }}
          {...attributes}
          {...listeners}
          className={`group/note relative flex items-center gap-2 h-8 cursor-pointer rounded-lg select-none transition-colors ${
            isDragging
              ? "opacity-40 z-20"
              : isValidDropOver
                ? "bg-accent/12 ring-1 ring-accent"
                : isHighlighted || isSelectedShortcut
                  ? "bg-bg-emphasis/90 text-text font-medium group-focus/notelist:ring-1 group-focus/notelist:ring-text-muted/40"
                  : isMultiSelected
                    ? "bg-bg-muted text-text"
                    : menuOpen
                      ? "bg-bg-muted text-text"
                      : "text-text/85 hover:text-text hover:bg-bg-muted/85"
          }`}
          style={{
            paddingLeft: `${depth * 14 + 10}px`,
            paddingRight: "6px",
            transform: CSS.Transform.toString(transform),
            transition,
          }}
          onClick={handleClick}
          role="button"
          tabIndex={-1}
        >
          <NoteIcon
            className={`w-3.75 h-3.75 stroke-[1.6] shrink-0 transition-colors ${
              isSelected ? "text-accent" : "text-text-muted/55 group-hover/note:text-text-muted"
            }`}
          />
          <span className="text-[13.5px] leading-none truncate flex-1">
            {cleanTitle(note.title)}
          </span>

          {/* Quiet folder indicator on pinned notes that belong to a folder */}
          {isPinnedShortcut && noteParentFolder && (
            <span
              title={`In ${noteParentFolder.replace(/\//g, " / ")}`}
              className="inline-flex items-center gap-1 text-[11px] text-text-muted/65 bg-bg-muted/75 px-1.5 py-0.5 rounded shrink-0 max-w-24 truncate"
            >
              <FolderIcon className="w-2.75 h-2.75 stroke-[1.7] shrink-0 opacity-80" />
              <span className="truncate">
                {noteParentFolder.includes("/")
                  ? noteParentFolder.substring(
                      noteParentFolder.lastIndexOf("/") + 1,
                    )
                  : noteParentFolder}
              </span>
            </span>
          )}

          {/* Fixed-slot right actions: compact age + Pin + More Options (zero shift under mouse) */}
          <div
            className="flex items-center gap-0.5 shrink-0"
            onPointerDown={stopDragPropagation}
            onClick={stopDragPropagation}
          >
            {note.modified > 0 && (
              <span
                title={`Last edited ${new Date(note.modified * 1000).toLocaleString()}`}
                className={`text-[11px] text-text-muted/55 tabular-nums select-none text-right ${
                  isPinned
                    ? "pr-0.5"
                    : menuOpen
                      ? "hidden"
                      : "min-w-6 flex items-center justify-end pr-0.5 group-hover/note:hidden group-has-[:focus-visible]/note:hidden"
                }`}
              >
                {formatCompactAge(note.modified, nowMs)}
              </span>
            )}
            <button
              type="button"
              onClick={handlePinToggle}
              title={isPinned ? "Unpin note" : "Pin note"}
              aria-label={isPinned ? "Unpin note" : "Pin note"}
              className={`w-6 h-6 rounded-md items-center justify-center transition-colors cursor-pointer ${
                isPinned
                  ? "flex text-accent/80 group-hover/note:text-accent hover:bg-bg-emphasis"
                  : menuOpen
                    ? "flex text-text-muted hover:text-text hover:bg-bg-emphasis"
                    : "hidden group-hover/note:flex group-has-[:focus-visible]/note:flex text-text-muted hover:text-text hover:bg-bg-emphasis"
              }`}
            >
              <PinIcon
                className={`w-3.5 h-3.5 stroke-[1.65] ${isPinned ? "fill-current" : ""}`}
              />
            </button>

            <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  title="More actions"
                  aria-label="More actions"
                  className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                    menuOpen
                      ? "bg-bg-emphasis text-text"
                      : "text-text-muted/45 group-hover/note:text-text-muted hover:text-text hover:bg-bg-emphasis"
                  }`}
                >
                  <MoreHorizontalIcon className="w-3.75 h-3.75 stroke-[1.8]" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  className={menuContentClass}
                  sideOffset={4}
                  align="end"
                  onCloseAutoFocus={(e) => e.preventDefault()}
                >
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={() => void handlePinToggle()}
                  >
                    <PinIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    {isPinned ? "Unpin" : "Pin"}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={() => onRename(note.id, cleanTitle(note.title))}
                  >
                    <PencilIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    Rename
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={() =>
                      void onDuplicate(note.id).catch((err) =>
                        toast.error(
                          `Failed to duplicate: ${err?.message || err}`,
                        ),
                      )
                    }
                  >
                    <CopyIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    Duplicate
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={() =>
                      window.dispatchEvent(
                        new CustomEvent("open-split-note", { detail: note.id }),
                      )
                    }
                  >
                    <ColumnsIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    Open to the Side
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={handleOpenInNewWindow}
                  >
                    <ExternalLinkIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    Open in New Window
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={() => void handleSaveAsTemplate()}
                  >
                    <NoteIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    Save as Template
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={handleCopyFilepath}
                  >
                    <CopyIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    Copy Path
                  </DropdownMenu.Item>
                  {noteParentFolder && onMoveToParent && (
                    <>
                      <DropdownMenu.Separator className={menuSeparatorClass} />
                      <DropdownMenu.Item
                        className={menuItemClass}
                        onSelect={handleMoveUp}
                      >
                        <ArrowUpIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                        Remove from Folder
                      </DropdownMenu.Item>
                    </>
                  )}
                  <DropdownMenu.Separator className={menuSeparatorClass} />
                  <DropdownMenu.Item
                    className={`${menuItemClass} text-red-500 hover:text-red-500 focus:text-red-500`}
                    onSelect={() => onDelete(note.id)}
                  >
                    <TrashIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    Delete
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>
      </ContextMenu.Trigger>

      {/* Full right-click context menu */}
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={menuContentClass}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() => void handlePinToggle()}
          >
            <PinIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            {isPinned ? "Unpin" : "Pin"}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() => onRename(note.id, cleanTitle(note.title))}
          >
            <PencilIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Rename
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() =>
              void onDuplicate(note.id).catch((err) =>
                toast.error(`Failed to duplicate: ${err?.message || err}`),
              )
            }
          >
            <CopyIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Duplicate
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() =>
              window.dispatchEvent(
                new CustomEvent("open-split-note", { detail: note.id }),
              )
            }
          >
            <ColumnsIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Open to the Side
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={handleOpenInNewWindow}
          >
            <ExternalLinkIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Open in New Window
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() => void handleSaveAsTemplate()}
          >
            <NoteIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Save as Template
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={handleCopyFilepath}
          >
            <CopyIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Copy Path
          </ContextMenu.Item>
          {noteParentFolder && onMoveToParent && (
            <>
              <ContextMenu.Separator className={menuSeparatorClass} />
              <ContextMenu.Item
                className={menuItemClass}
                onSelect={handleMoveUp}
              >
                <ArrowUpIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                Remove from Folder
              </ContextMenu.Item>
            </>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item
            className={`${menuItemClass} text-red-500 hover:text-red-500 focus:text-red-500`}
            onSelect={() => onDelete(note.id)}
          >
            <TrashIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Delete
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
});

// Collapsible workspace/folder pill row (sortable to reorder, droppable for notes)
interface FolderItemProps {
  folder: FolderNode;
  depth: number;
  parentPath: string;
  siblingPaths: string[];
  collapsedFolders: Set<string>;
  onToggleCollapse: (path: string) => void;
  selectedNoteId: string | null;
  pinnedIds: Set<string>;
  multiSelectedNoteIds: Set<string>;
  onNoteClick: (id: string, event: React.MouseEvent) => void;
  focusedItemKey: string | null;
  onCreateNoteHere: (path: string) => void;
  onNewSubfolder: (parentPath: string) => void;
  onRenameFolder: (path: string, currentName: string) => void;
  onDeleteFolder: (path: string) => void;
  onPinNote: (id: string) => Promise<void>;
  onUnpinNote: (id: string) => Promise<void>;
  onDuplicateNote: (id: string) => Promise<void>;
  onRenameNote: (id: string, currentTitle: string) => void;
  onDeleteNote: (id: string) => void;
  onMoveNoteToParent: (id: string, targetFolder: string) => void;
  onMoveFolderToParent: (path: string, targetParent: string) => void;
  nowMs: number;
}

const FolderItemComponent = memo(function FolderItem({
  folder,
  depth,
  parentPath,
  siblingPaths,
  collapsedFolders,
  onToggleCollapse,
  selectedNoteId,
  pinnedIds,
  multiSelectedNoteIds,
  onNoteClick,
  focusedItemKey,
  onCreateNoteHere,
  onNewSubfolder,
  onRenameFolder,
  onDeleteFolder,
  onPinNote,
  onUnpinNote,
  onDuplicateNote,
  onRenameNote,
  onDeleteNote,
  onMoveNoteToParent,
  onMoveFolderToParent,
  nowMs,
}: FolderItemProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { active } = useDndContext();

  const isCollapsed = collapsedFolders.has(folder.path);
  const noteCount = countNotesInFolder(folder);
  const isEmpty = noteCount === 0 && folder.children.length === 0;
  const pinnedNotesInFolder = useMemo(
    () => folder.notes.filter((n) => pinnedIds.has(n.id)),
    [folder.notes, pinnedIds],
  );
  const unpinnedNotesInFolder = useMemo(
    () => folder.notes.filter((n) => !pinnedIds.has(n.id)),
    [folder.notes, pinnedIds],
  );
  const hasBothPinnedAndUnpinned =
    pinnedNotesInFolder.length > 0 && unpinnedNotesInFolder.length > 0;
  const folderNoteIds = useMemo(
    () => folder.notes.map((n) => n.id),
    [folder.notes],
  );
  const childFolderPaths = useMemo(
    () => folder.children.map((c) => c.path),
    [folder.children],
  );
  const isFocused = focusedItemKey === `folder:${folder.path}`;

  const handleClick = useCallback(() => {
    onToggleCollapse(folder.path);
  }, [onToggleCollapse, folder.path]);

  const handleNewNoteClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onCreateNoteHere(folder.path);
      if (isCollapsed) {
        onToggleCollapse(folder.path);
      }
    },
    [folder.path, isCollapsed, onCreateNoteHere, onToggleCollapse],
  );

  const handleMoveFolderUp = useCallback(() => {
    if (!folder.path.includes("/")) return;
    void Promise.resolve(onMoveFolderToParent(folder.path, "")).catch((err) =>
      toast.error(`Failed to remove from folder: ${err?.message || err}`),
    );
  }, [folder.path, onMoveFolderToParent]);

  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({
    id: `folder:${folder.path}`,
    data: {
      type: "folder",
      path: folder.path,
      parentPath,
      orderedPaths: siblingPaths,
    },
  });

  // When dragging a note, keep folders stationary and show a clear drop target ring;
  // when dragging a sibling folder, smoothly animate sortable reordering.
  const isDraggingNote = active?.data.current?.type === "note";
  const isDraggingSiblingFolder =
    active?.data.current?.type === "folder" &&
    active?.data.current?.parentPath === parentPath;
  const showDropHighlight = isOver && isDraggingNote;

  const stopDragPropagation = (e: React.PointerEvent | React.MouseEvent) => {
    e.stopPropagation();
  };

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={setSortableRef}
          style={{
            transform: isDraggingSiblingFolder
              ? CSS.Transform.toString(transform)
              : undefined,
            transition: isDraggingSiblingFolder ? transition : undefined,
          }}
          className={isDragging ? "opacity-40 z-20" : ""}
        >
          <div
            {...attributes}
            {...listeners}
            className={`group/folder relative flex items-center gap-1.5 h-8 cursor-pointer rounded-lg select-none transition-colors ${
              showDropHighlight
                ? "bg-accent/12 ring-1 ring-accent"
                : isFocused
                  ? "bg-bg-muted/70 ring-1 ring-text-muted/30"
                  : menuOpen
                    ? "bg-bg-muted"
                    : "hover:bg-bg-muted/85"
            }`}
            style={{ paddingLeft: `${depth * 14 + 8}px`, paddingRight: "6px" }}
            onClick={handleClick}
            role="button"
            tabIndex={-1}
          >
            {isCollapsed ? (
              <ChevronRightIcon className="w-3.5 h-3.5 stroke-[1.8] text-text-muted/60 shrink-0" />
            ) : (
              <ChevronDownIcon className="w-3.5 h-3.5 stroke-[1.8] text-text-muted/60 shrink-0" />
            )}
            <FolderIcon className="w-3.75 h-3.75 stroke-[1.6] shrink-0 transition-colors text-text-muted/70 group-hover/folder:text-text-muted" />
            <span className="text-[13.5px] font-medium text-text/85 group-hover/folder:text-text truncate flex-1">
              {folder.name}
            </span>

            {/* Fixed-slot right actions: count/+ on left, More Options always visible */}
            <div
              className="flex items-center gap-0.5 shrink-0"
              onPointerDown={stopDragPropagation}
              onClick={stopDragPropagation}
            >
              {noteCount > 0 && (
                <span
                  className={`w-6 h-6 items-center justify-center text-[11px] text-text-muted/55 tabular-nums ${
                    menuOpen
                      ? "hidden"
                      : "flex group-hover/folder:hidden group-has-[:focus-visible]/folder:hidden"
                  }`}
                >
                  {noteCount}
                </span>
              )}
              <button
                type="button"
                onClick={handleNewNoteClick}
                title={`New note in ${folder.name}`}
                aria-label={`New note in ${folder.name}`}
                className={`w-6 h-6 rounded-md items-center justify-center text-text-muted hover:text-text hover:bg-bg-emphasis transition-colors cursor-pointer ${
                  menuOpen
                    ? "flex"
                    : "hidden group-hover/folder:flex group-has-[:focus-visible]/folder:flex"
                }`}
              >
                <PlusIcon className="w-3.5 h-3.5 stroke-[1.8]" />
              </button>

              <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
                <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    title="More folder actions"
                    aria-label="More folder actions"
                    className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                      menuOpen
                        ? "bg-bg-emphasis text-text"
                        : "text-text-muted/45 group-hover/folder:text-text-muted hover:text-text hover:bg-bg-emphasis"
                    }`}
                  >
                    <MoreHorizontalIcon className="w-3.75 h-3.75 stroke-[1.8]" />
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    className={menuContentClass}
                    sideOffset={4}
                    align="end"
                    onCloseAutoFocus={(e) => e.preventDefault()}
                  >
                    <DropdownMenu.Item
                      className={menuItemClass}
                      onSelect={() => {
                        onCreateNoteHere(folder.path);
                        if (isCollapsed) onToggleCollapse(folder.path);
                      }}
                    >
                      <AddNoteIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                      New Note
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      className={menuItemClass}
                      onSelect={() => onNewSubfolder(folder.path)}
                    >
                      <FolderPlusIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                      New Subfolder
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator className={menuSeparatorClass} />
                    <DropdownMenu.Item
                      className={menuItemClass}
                      onSelect={() => {
                        const parts = folder.path.split("/");
                        onRenameFolder(folder.path, parts[parts.length - 1]);
                      }}
                    >
                      <PencilIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                      Rename
                    </DropdownMenu.Item>
                    {folder.path.includes("/") && (
                      <DropdownMenu.Item
                        className={menuItemClass}
                        onSelect={handleMoveFolderUp}
                      >
                        <ArrowUpIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                        Remove from Folder
                      </DropdownMenu.Item>
                    )}
                    <DropdownMenu.Separator className={menuSeparatorClass} />
                    <DropdownMenu.Item
                      className={`${menuItemClass} text-red-500 hover:text-red-500 focus:text-red-500`}
                      onSelect={() => onDeleteFolder(folder.path)}
                    >
                      <TrashIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                      Delete Folder
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
          </div>

          {!isCollapsed && (
            <div className="relative flex flex-col gap-0.5 mt-0.5">
              {/* Quiet vertical tree guide line */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-1 w-px bg-border/60"
                style={{ left: `${depth * 14 + 15}px` }}
              />
              {folder.children.length > 0 && (
                <SortableContext
                  items={folder.children.map((c) => `folder:${c.path}`)}
                  strategy={verticalListSortingStrategy}
                >
                  {folder.children.map((child) => (
                    <FolderItemComponent
                      key={child.path}
                      folder={child}
                      depth={depth + 1}
                      parentPath={folder.path}
                      siblingPaths={childFolderPaths}
                      collapsedFolders={collapsedFolders}
                      onToggleCollapse={onToggleCollapse}
                      selectedNoteId={selectedNoteId}
                      focusedItemKey={focusedItemKey}
                      pinnedIds={pinnedIds}
                      multiSelectedNoteIds={multiSelectedNoteIds}
                      onNoteClick={onNoteClick}
                      onCreateNoteHere={onCreateNoteHere}
                      onNewSubfolder={onNewSubfolder}
                      onRenameFolder={onRenameFolder}
                      onDeleteFolder={onDeleteFolder}
                      onPinNote={onPinNote}
                      onUnpinNote={onUnpinNote}
                      onDuplicateNote={onDuplicateNote}
                      onRenameNote={onRenameNote}
                      onDeleteNote={onDeleteNote}
                      onMoveNoteToParent={onMoveNoteToParent}
                      onMoveFolderToParent={onMoveFolderToParent}
                      nowMs={nowMs}
                    />
                  ))}
                </SortableContext>
              )}
              <SortableContext
                items={folder.notes.map((n) => `note:${n.id}`)}
                strategy={verticalListSortingStrategy}
              >
                {pinnedNotesInFolder.map((note) => (
                  <FileItem
                    key={note.id}
                    note={note}
                    depth={depth + 1}
                    isSelected={selectedNoteId === note.id}
                    isMultiSelected={multiSelectedNoteIds.has(note.id)}
                    isPinned={true}
                    isPinnedShortcut={false}
                    sortableScope={folder.path}
                    orderedIds={folderNoteIds}
                    onNoteClick={onNoteClick}
                    onPin={onPinNote}
                    onUnpin={onUnpinNote}
                    onDuplicate={onDuplicateNote}
                    onRename={onRenameNote}
                    onDelete={onDeleteNote}
                    onMoveToParent={onMoveNoteToParent}
                    focusedItemKey={focusedItemKey}
                    nowMs={nowMs}
                  />
                ))}
                {hasBothPinnedAndUnpinned && (
                  <div
                    className="my-0.5 border-t border-border/50"
                    style={{
                      marginLeft: `${(depth + 1) * 14 + 10}px`,
                      marginRight: "8px",
                    }}
                  />
                )}
                {unpinnedNotesInFolder.map((note) => (
                  <FileItem
                    key={note.id}
                    note={note}
                    depth={depth + 1}
                    isSelected={selectedNoteId === note.id}
                    isMultiSelected={multiSelectedNoteIds.has(note.id)}
                    isPinned={false}
                    isPinnedShortcut={false}
                    sortableScope={folder.path}
                    orderedIds={folderNoteIds}
                    onNoteClick={onNoteClick}
                    onPin={onPinNote}
                    onUnpin={onUnpinNote}
                    onDuplicate={onDuplicateNote}
                    onRename={onRenameNote}
                    onDelete={onDeleteNote}
                    onMoveToParent={onMoveNoteToParent}
                    focusedItemKey={focusedItemKey}
                    nowMs={nowMs}
                  />
                ))}
              </SortableContext>
              {isEmpty && (
                <div
                  className="text-xs text-text-muted/50 py-1.5 select-none"
                  style={{ paddingLeft: `${(depth + 1) * 14 + 12}px` }}
                >
                  No notes yet
                </div>
              )}
            </div>
          )}
        </div>
      </ContextMenu.Trigger>

      {/* Full right-click context menu */}
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={menuContentClass}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() => {
              onCreateNoteHere(folder.path);
              if (isCollapsed) onToggleCollapse(folder.path);
            }}
          >
            <AddNoteIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            New Note
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() => onNewSubfolder(folder.path)}
          >
            <FolderPlusIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            New Subfolder
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() => {
              const parts = folder.path.split("/");
              onRenameFolder(folder.path, parts[parts.length - 1]);
            }}
          >
            <PencilIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Rename
          </ContextMenu.Item>
          {folder.path.includes("/") && (
            <ContextMenu.Item
              className={menuItemClass}
              onSelect={handleMoveFolderUp}
            >
              <ArrowUpIcon className="w-3.75 h-3.75 stroke-[1.6]" />
              Remove from Folder
            </ContextMenu.Item>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item
            className={`${menuItemClass} text-red-500 hover:text-red-500 focus:text-red-500`}
            onSelect={() => onDeleteFolder(folder.path)}
          >
            <TrashIcon className="w-3.75 h-3.75 stroke-[1.6]" />
            Delete Folder
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
});

interface FolderTreeViewProps {
  pinnedIds: Set<string>;
  settings: Settings | null;
  multiSelectedNoteIds: Set<string>;
  setMultiSelectedNoteIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  lastClickedNoteId: string | null;
  setLastClickedNoteId: React.Dispatch<React.SetStateAction<string | null>>;
}

export function FolderTreeView({
  pinnedIds,
  settings,
  multiSelectedNoteIds,
  setMultiSelectedNoteIds,
  lastClickedNoteId,
  setLastClickedNoteId,
}: FolderTreeViewProps) {
  const {
    notes,
    selectedNoteId,
    selectNote,
    createNote,
    createNoteInFolder,
    createFolder,
    deleteFolder,
    renameFolder,
    pinNote,
    unpinNote,
    duplicateNote,
    renameNote,
    deleteNote,
    moveNote,
    moveFolder,
  } = useNotes();
  const { noteSortOrder, setNoteSortOrder } = useTheme();

  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() =>
    loadStringSet(COLLAPSED_FOLDERS_KEY),
  );
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() =>
    loadStringSet(COLLAPSED_SECTIONS_KEY),
  );

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [folderToDelete, setFolderToDelete] = useState<string | null>(null);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [folderToRename, setFolderToRename] = useState<string | null>(null);
  const [renameDefaultValue, setRenameDefaultValue] = useState("");
  const [renameNoteDialogOpen, setRenameNoteDialogOpen] = useState(false);
  const [noteToRename, setNoteToRename] = useState<string | null>(null);
  const [renameNoteDefaultValue, setRenameNoteDefaultValue] = useState("");
  const [subfolderDialogOpen, setSubfolderDialogOpen] = useState(false);
  const [subfolderParent, setSubfolderParent] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [knownFolders, setKnownFolders] = useState<string[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const containerRef = useRef<HTMLDivElement>(null);

  // Refresh compact relative ages every 60s
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Prune stale IDs from multiSelectedNoteIds when notes change (delete/rename/folder switch)
  useEffect(() => {
    setMultiSelectedNoteIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(notes.map((n) => n.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [notes, setMultiSelectedNoteIds]);

  // Root-level drop target at bottom of sidebar so notes/folders can be dragged back to root
  const { setNodeRef: setRootDropRef, isOver: isOverRoot, active: rootDragActive } = useDroppable({
    id: "drop-root-area",
    data: { type: "folder", path: "" },
  });
  const isOverRootNested =
    isOverRoot &&
    ((rootDragActive?.data.current?.type === "note" &&
      typeof rootDragActive.data.current.id === "string" &&
      rootDragActive.data.current.id.includes("/")) ||
      (rootDragActive?.data.current?.type === "folder" &&
        typeof rootDragActive.data.current.path === "string" &&
        rootDragActive.data.current.path.includes("/")));

  // Derive a stable folder-structure key from note paths so listFolders() doesn't fire on every autosave
  const noteFoldersSignature = useMemo(() => {
    const dirs = new Set<string>();
    for (const n of notes) {
      const idx = n.id.lastIndexOf("/");
      if (idx > 0) dirs.add(n.id.slice(0, idx));
    }
    return Array.from(dirs).sort().join("|");
  }, [notes]);

  // Load known folders from disk (includes empty folders) only when folder structure or settings change
  useEffect(() => {
    notesService
      .listFolders()
      .then(setKnownFolders)
      .catch(() => setKnownFolders([]));
  }, [noteFoldersSignature, settings]);

  // Persist collapsed states
  useEffect(() => {
    saveStringSet(COLLAPSED_FOLDERS_KEY, collapsedFolders);
  }, [collapsedFolders]);

  useEffect(() => {
    saveStringSet(COLLAPSED_SECTIONS_KEY, collapsedSections);
  }, [collapsedSections]);

  const tree = useMemo(
    () =>
      buildFolderTree(
        notes,
        pinnedIds,
        knownFolders,
        settings?.noteOrder,
        settings?.folderOrder,
        noteSortOrder,
      ),
    [
      notes,
      pinnedIds,
      knownFolders,
      settings?.noteOrder,
      settings?.folderOrder,
      noteSortOrder,
    ],
  );

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of notes) {
      for (const tag of n.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }, [notes]);

  // All pinned notes (unfiled + notes inside folders) in user's pinnedNoteIds order
  const allPinnedNotes = useMemo(() => {
    const byId = new Map(notes.map((n) => [n.id, n]));
    const ordered: NoteMetadata[] = [];
    const seen = new Set<string>();
    for (const id of settings?.pinnedNoteIds || []) {
      const meta = byId.get(id);
      if (meta && !seen.has(id)) {
        ordered.push(meta);
        seen.add(id);
      }
    }
    for (const n of notes) {
      if (pinnedIds.has(n.id) && !seen.has(n.id)) {
        ordered.push(n);
        seen.add(n.id);
      }
    }
    return ordered;
  }, [notes, pinnedIds, settings?.pinnedNoteIds]);

  const handleToggleCollapse = useCallback((path: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  const handleToggleSection = useCallback((sectionId: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }
      return next;
    });
  }, []);

  // Expand a folder and all its ancestors
  const expandFolder = useCallback((folderPath: string) => {
    if (!folderPath) return;
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      const parts = folderPath.split("/");
      for (let i = 1; i <= parts.length; i++) {
        next.delete(parts.slice(0, i).join("/"));
      }
      return next;
    });
  }, []);

  // Listen for expand-folder events (from drag-drop in Sidebar, or search navigation)
  useEffect(() => {
    const handler = (e: Event) => {
      const path = (e as CustomEvent<string>).detail;
      if (path) expandFolder(path);
    };
    window.addEventListener("expand-folder", handler);
    return () => window.removeEventListener("expand-folder", handler);
  }, [expandFolder]);

  const handleNewSubfolder = useCallback((parentPath: string) => {
    setSubfolderParent(parentPath);
    setSubfolderDialogOpen(true);
  }, []);

  const handleRenameFolder = useCallback(
    (path: string, currentName: string) => {
      setFolderToRename(path);
      setRenameDefaultValue(currentName);
      setRenameDialogOpen(true);
    },
    [],
  );

  const handleDeleteFolder = useCallback((path: string) => {
    setFolderToDelete(path);
    setDeleteDialogOpen(true);
  }, []);

  const handleDeleteConfirm = useCallback(async () => {
    if (folderToDelete && !isDeleting) {
      setIsDeleting(true);
      try {
        await deleteFolder(folderToDelete);
        setFolderToDelete(null);
        setDeleteDialogOpen(false);
      } catch (error) {
        console.error("Failed to delete folder:", error);
        toast.error(
          error instanceof Error ? error.message : "Failed to delete folder",
        );
      } finally {
        setIsDeleting(false);
      }
    }
  }, [folderToDelete, deleteFolder, isDeleting]);

  const handleRenameNote = useCallback(
    (noteId: string, currentTitle: string) => {
      setNoteToRename(noteId);
      setRenameNoteDefaultValue(currentTitle);
      setRenameNoteDialogOpen(true);
    },
    [],
  );

  const handleRenameNoteConfirm = useCallback(
    async (newTitle: string) => {
      if (!noteToRename) return;
      try {
        await renameNote(noteToRename, newTitle);
        setNoteToRename(null);
        setRenameNoteDialogOpen(false);
      } catch (error) {
        console.error("Failed to rename note:", error);
        toast.error(getErrorMessage(error, "Failed to rename note"));
      }
    },
    [noteToRename, renameNote],
  );

  const handleDeleteNote = useCallback(
    (noteId: string) => {
      void deleteNote(noteId).catch((error) => {
        console.error("Failed to delete note:", error);
        toast.error(
          error instanceof Error ? error.message : "Failed to delete note",
        );
      });
    },
    [deleteNote],
  );

  const handleRenameConfirm = useCallback(
    async (newName: string) => {
      if (folderToRename) {
        try {
          await renameFolder(folderToRename, newName);
          setFolderToRename(null);
          setRenameDialogOpen(false);
        } catch (error) {
          console.error("Failed to rename folder:", error);
          toast.error(
            error instanceof Error ? error.message : "Failed to rename folder",
          );
        }
      }
    },
    [folderToRename, renameFolder],
  );

  const handleSubfolderConfirm = useCallback(
    async (name: string) => {
      try {
        await createFolder(subfolderParent, name);
        expandFolder(subfolderParent);
        setSubfolderDialogOpen(false);
      } catch (error) {
        console.error("Failed to create subfolder:", error);
        toast.error(
          error instanceof Error ? error.message : "Failed to create folder",
        );
      }
    },
    [subfolderParent, createFolder, expandFolder],
  );

  // Flat list of visible items for keyboard navigation
  const visibleItems = useMemo(
    () =>
      getVisibleItems(
        tree,
        allPinnedNotes,
        pinnedIds,
        collapsedFolders,
        collapsedSections,
      ),
    [tree, allPinnedNotes, pinnedIds, collapsedFolders, collapsedSections],
  );

  // Visible note IDs in order (for Shift+Click range computation)
  const visibleNoteIds = useMemo(
    () =>
      visibleItems
        .filter(
          (item): item is { type: "note"; id: string } => item.type === "note",
        )
        .map((item) => item.id),
    [visibleItems],
  );

  const handleNoteClick = useCallback(
    (noteId: string, event: React.MouseEvent) => {
      const isMeta = event.metaKey || event.ctrlKey;
      const isShift = event.shiftKey;

      if (isShift) {
        const anchor = lastClickedNoteId ?? selectedNoteId;
        if (anchor) {
          let anchorIdx = visibleNoteIds.indexOf(anchor);
          if (anchorIdx === -1 && selectedNoteId) {
            anchorIdx = visibleNoteIds.indexOf(selectedNoteId);
          }
          const targetIdx = visibleNoteIds.indexOf(noteId);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            const range = new Set(visibleNoteIds.slice(start, end + 1));
            if (selectedNoteId) range.add(selectedNoteId);
            setMultiSelectedNoteIds(range);
          }
        }
      } else if (isMeta) {
        setMultiSelectedNoteIds((prev) => {
          const next = new Set(prev);
          if (selectedNoteId && !next.has(selectedNoteId)) {
            next.add(selectedNoteId);
          }
          if (next.has(noteId)) {
            next.delete(noteId);
          } else {
            next.add(noteId);
          }
          return next;
        });
        setLastClickedNoteId(noteId);
      } else {
        setMultiSelectedNoteIds(new Set([noteId]));
        setLastClickedNoteId(noteId);
        selectNote(noteId);
      }
    },
    [
      lastClickedNoteId,
      visibleNoteIds,
      selectedNoteId,
      setMultiSelectedNoteIds,
      setLastClickedNoteId,
      selectNote,
    ],
  );

  // Track which item is focused for keyboard nav (separate from note selection)
  const [focusedItemKey, setFocusedItemKey] = useState<string | null>(null);

  useEffect(() => {
    if (selectedNoteId) {
      setFocusedItemKey(`note:${selectedNoteId}`);
    }
  }, [selectedNoteId]);

  const itemKey = (item: TreeItem) =>
    item.type === "note"
      ? item.pinned
        ? `pinned:note:${item.id}`
        : `note:${item.id}`
      : `folder:${item.path}`;

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl?.closest(
          "[data-radix-menu-content], [role='menu'], button, input, textarea, [role='dialog'], [role='alertdialog']",
        )
      ) {
        return;
      }

      if (
        e.key !== "ArrowDown" &&
        e.key !== "ArrowUp" &&
        e.key !== "Enter" &&
        e.key !== "Escape"
      ) {
        return;
      }

      if (e.key === "Escape") {
        if (
          multiSelectedNoteIds.size > 1 ||
          (multiSelectedNoteIds.size === 1 &&
            (!selectedNoteId || !multiSelectedNoteIds.has(selectedNoteId)))
        ) {
          setMultiSelectedNoteIds(new Set());
          setLastClickedNoteId(null);
        } else {
          containerRef.current?.blur();
        }
        return;
      }

      if (visibleItems.length === 0) return;
      e.preventDefault();
      e.stopPropagation();

      const currentIndex = visibleItems.findIndex(
        (item) => itemKey(item) === focusedItemKey,
      );

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        let newIndex: number;
        if (e.key === "ArrowDown") {
          newIndex =
            currentIndex < visibleItems.length - 1 ? currentIndex + 1 : 0;
        } else {
          newIndex =
            currentIndex > 0 ? currentIndex - 1 : visibleItems.length - 1;
        }
        const item = visibleItems[newIndex];
        setFocusedItemKey(itemKey(item));
        if (item.type === "note") {
          selectNote(item.id);
        }
      } else if (e.key === "Enter") {
        if (currentIndex < 0) return;
        const item = visibleItems[currentIndex];
        if (item.type === "folder") {
          handleToggleCollapse(item.path);
        } else {
          const editor = document.querySelector(".ProseMirror") as HTMLElement;
          if (editor) editor.focus();
        }
      }
    },
    [
      visibleItems,
      focusedItemKey,
      selectNote,
      handleToggleCollapse,
      multiSelectedNoteIds,
      selectedNoteId,
      setMultiSelectedNoteIds,
      setLastClickedNoteId,
    ],
  );

  // Listen for focus requests
  useEffect(() => {
    const handleFocus = () => {
      containerRef.current?.focus();
      if (!focusedItemKey && visibleItems.length > 0) {
        const selected = visibleItems.find(
          (item) => item.type === "note" && item.id === selectedNoteId,
        );
        setFocusedItemKey(
          selected ? itemKey(selected) : itemKey(visibleItems[0]),
        );
      }
    };
    window.addEventListener("focus-note-list", handleFocus);
    return () => window.removeEventListener("focus-note-list", handleFocus);
  }, [focusedItemKey, visibleItems, selectedNoteId]);

  const topFolderPaths = useMemo(
    () => tree.folders.map((f) => f.path),
    [tree.folders],
  );

  const pinnedNoteOrderIds = useMemo(
    () => allPinnedNotes.map((n) => n.id),
    [allPinnedNotes],
  );

  // Uncategorized top-level notes: exclude pinned root notes so they aren't duplicated in Notes
  const unpinnedRootNotes = useMemo(
    () => tree.rootNotes.filter((n) => !pinnedIds.has(n.id)),
    [tree.rootNotes, pinnedIds],
  );

  const rootNoteOrderIds = useMemo(
    () => unpinnedRootNotes.map((n) => n.id),
    [unpinnedRootNotes],
  );

  const hasPinned = allPinnedNotes.length > 0;
  const hasFolders = tree.folders.length > 0;
  const isPinnedCollapsed = collapsedSections.has("pinned");
  const isFoldersCollapsed = collapsedSections.has("folders");
  const isNotesCollapsed = collapsedSections.has("notes");

  const handleRequestNewTopFolder = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setSubfolderParent("");
    setSubfolderDialogOpen(true);
  }, []);

  const handleRequestNewRootNote = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      void createNote();
    },
    [createNote],
  );

  const sortOptions: { value: NoteSortOrder; label: string }[] = [
    { value: "custom", label: "Custom order" },
    { value: "modified", label: "Last edited" },
    { value: "title", label: "Title (A–Z)" },
    { value: "created", label: "Date created" },
  ];
  const currentSortLabel =
    sortOptions.find((o) => o.value === noteSortOrder)?.label ?? "Custom order";
  const isTagsCollapsed = collapsedSections.has("tags");

  const sortMenuButton = (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          title={`Sort notes: ${currentSortLabel}`}
          aria-label={`Sort notes (${currentSortLabel})`}
          className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            noteSortOrder !== "custom"
              ? "text-accent hover:bg-bg-muted"
              : "text-text-muted/75 hover:text-text hover:bg-bg-muted"
          }`}
        >
          <ArrowUpDownIcon className="w-3.5 h-3.5 stroke-[1.7]" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={menuContentClass}
          sideOffset={4}
          align="end"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-text-muted/70">
            Sort notes
          </div>
          {sortOptions.map((opt) => (
            <DropdownMenu.Item
              key={opt.value}
              className={menuItemClass}
              onSelect={() => setNoteSortOrder(opt.value)}
            >
              <span className="flex-1">{opt.label}</span>
              {noteSortOrder === opt.value && (
                <CheckIcon className="w-3.5 h-3.5 stroke-[2] text-accent shrink-0" />
              )}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );

  const newNoteAndFolderActions = (
    <>
      <button
        type="button"
        onClick={handleRequestNewRootNote}
        title="New note"
        aria-label="New note"
        className="w-6 h-6 rounded-md flex items-center justify-center text-text-muted/75 hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
      >
        <AddNoteIcon className="w-3.75 h-3.75 stroke-[1.6]" />
      </button>
      <button
        type="button"
        onClick={handleRequestNewTopFolder}
        title="New folder"
        aria-label="New folder"
        className="w-6 h-6 rounded-md flex items-center justify-center text-text-muted/75 hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
      >
        <FolderPlusIcon className="w-3.75 h-3.75 stroke-[1.6]" />
      </button>
    </>
  );

  return (
    <>
      <div
        ref={containerRef}
        tabIndex={0}
        role="tree"
        aria-label="Notes and folders"
        data-note-list
        data-folder-tree
        className="group/notelist flex flex-col min-h-full px-2 py-1 outline-none"
        onKeyDown={handleKeyDown}
      >
        {/* 1. Pinned notes section (unfiled + folder notes; folder notes also remain visible in their folder) */}
        {hasPinned && (
          <div className="pb-1">
            <SectionHeader
              label="Pinned"
              isCollapsed={isPinnedCollapsed}
              onToggle={() => handleToggleSection("pinned")}
              action={
                !hasFolders && unpinnedRootNotes.length === 0
                  ? newNoteAndFolderActions
                  : undefined
              }
            />
            {!isPinnedCollapsed && (
              <div className="flex flex-col gap-0.5">
                <SortableContext
                  items={allPinnedNotes.map((n) => `pinned:note:${n.id}`)}
                  strategy={verticalListSortingStrategy}
                >
                  {allPinnedNotes.map((note) => (
                    <FileItem
                      key={`pinned:${note.id}`}
                      note={note}
                      depth={0}
                      isSelected={selectedNoteId === note.id}
                      isMultiSelected={multiSelectedNoteIds.has(note.id)}
                      isPinned={true}
                      isPinnedShortcut={true}
                      idPrefix="pinned:"
                      sortableScope="__pinned__"
                      orderedIds={pinnedNoteOrderIds}
                      onNoteClick={handleNoteClick}
                      onPin={pinNote}
                      onUnpin={unpinNote}
                      onDuplicate={duplicateNote}
                      onRename={handleRenameNote}
                      onDelete={handleDeleteNote}
                      onMoveToParent={moveNote}
                      focusedItemKey={focusedItemKey}
                      nowMs={nowMs}
                    />
                  ))}
                </SortableContext>
              </div>
            )}
          </div>
        )}

        {/* 2. Folders section (drag folders to reorder in any order) */}
        {hasFolders && (
          <div
            className={
              hasPinned ? "mt-2 pt-1.5 border-t border-border/50 pb-1" : "pb-1"
            }
          >
            <SectionHeader
              label="Folders"
              isCollapsed={isFoldersCollapsed}
              onToggle={() => handleToggleSection("folders")}
              action={
                <>
                  {sortMenuButton}
                  <button
                    type="button"
                    onClick={handleRequestNewTopFolder}
                    title="New folder"
                    aria-label="New folder"
                    className="w-6 h-6 rounded-md flex items-center justify-center text-text-muted/75 hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
                  >
                    <FolderPlusIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                  </button>
                </>
              }
            />
            {!isFoldersCollapsed && (
              <div className="flex flex-col gap-0.5">
                <SortableContext
                  items={tree.folders.map((f) => `folder:${f.path}`)}
                  strategy={verticalListSortingStrategy}
                >
                  {tree.folders.map((folder) => (
                    <FolderItemComponent
                      key={folder.path}
                      folder={folder}
                      depth={0}
                      parentPath=""
                      siblingPaths={topFolderPaths}
                      collapsedFolders={collapsedFolders}
                      onToggleCollapse={handleToggleCollapse}
                      selectedNoteId={selectedNoteId}
                      focusedItemKey={focusedItemKey}
                      pinnedIds={pinnedIds}
                      multiSelectedNoteIds={multiSelectedNoteIds}
                      onNoteClick={handleNoteClick}
                      onCreateNoteHere={createNoteInFolder}
                      onNewSubfolder={handleNewSubfolder}
                      onRenameFolder={handleRenameFolder}
                      onDeleteFolder={handleDeleteFolder}
                      onPinNote={pinNote}
                      onUnpinNote={unpinNote}
                      onDuplicateNote={duplicateNote}
                      onRenameNote={handleRenameNote}
                      onDeleteNote={handleDeleteNote}
                      onMoveNoteToParent={moveNote}
                      onMoveFolderToParent={moveFolder}
                      nowMs={nowMs}
                    />
                  ))}
                </SortableContext>
              </div>
            )}
          </div>
        )}

        {/* 3. Uncategorized notes section + tail drop target to remove notes from folders */}
        <div
          ref={setRootDropRef}
          className={`flex-1 flex flex-col min-h-8 rounded-lg transition-colors ${
            hasPinned || hasFolders ? "mt-2 pt-1.5 border-t border-border/50" : ""
          } ${isOverRootNested ? "bg-accent/10 ring-1 ring-accent/50" : ""}`}
        >
          {(unpinnedRootNotes.length > 0 || (!hasFolders && !hasPinned)) && (
            <div className="mb-1">
              <SectionHeader
                label="Notes"
                isCollapsed={isNotesCollapsed}
                onToggle={() => handleToggleSection("notes")}
                action={
                  !hasFolders ? (
                    <>
                      {sortMenuButton}
                      {newNoteAndFolderActions}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRequestNewRootNote}
                      title="New note"
                      aria-label="New note"
                      className="w-6 h-6 rounded-md flex items-center justify-center text-text-muted/75 hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
                    >
                      <AddNoteIcon className="w-3.75 h-3.75 stroke-[1.6]" />
                    </button>
                  )
                }
              />
              {!isNotesCollapsed && (
                <div className="flex flex-col gap-0.5">
                  {unpinnedRootNotes.length === 0 &&
                    !hasFolders &&
                    !hasPinned && (
                      <div className="px-3 py-4 text-center text-xs text-text-muted/75 select-none">
                        No notes yet
                      </div>
                    )}
                  <SortableContext
                    items={unpinnedRootNotes.map((n) => `note:${n.id}`)}
                    strategy={verticalListSortingStrategy}
                  >
                    {unpinnedRootNotes.map((note) => (
                      <FileItem
                        key={note.id}
                        note={note}
                        depth={0}
                        isSelected={selectedNoteId === note.id}
                        isMultiSelected={multiSelectedNoteIds.has(note.id)}
                        isPinned={false}
                        sortableScope=""
                        orderedIds={rootNoteOrderIds}
                        onNoteClick={handleNoteClick}
                        onPin={pinNote}
                        onUnpin={unpinNote}
                        onDuplicate={duplicateNote}
                        onRename={handleRenameNote}
                        onDelete={handleDeleteNote}
                        focusedItemKey={focusedItemKey}
                        nowMs={nowMs}
                      />
                    ))}
                  </SortableContext>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. Tags section (only shown when notes contain #tags; opens SearchModal filtered) */}
        {allTags.length > 0 && (
          <div className="mt-2 pt-1.5 pb-1.5 border-t border-border/50 shrink-0">
            <SectionHeader
              label="Tags"
              isCollapsed={isTagsCollapsed}
              onToggle={() => handleToggleSection("tags")}
            />
            {!isTagsCollapsed && (
              <div className="flex flex-wrap gap-1 px-1.5 pt-1">
                {allTags.map(({ tag, count }) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent("filter-by-tag", { detail: tag }),
                      )
                    }
                    title={`Filter notes by #${tag}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs text-text-muted hover:text-text bg-bg-muted/60 hover:bg-bg-muted transition-colors cursor-pointer max-w-full"
                  >
                    <span className="text-accent/85">#</span>
                    <span className="truncate">{tag}</span>
                    <span className="text-[10px] text-text-muted/60 tabular-nums shrink-0">
                      {count}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Delete folder confirmation dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {folderToDelete
                ? `Delete folder "${folderToDelete.split("/").pop()}"?`
                : "Delete folder?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                if (!folderToDelete) {
                  return "This will permanently delete the folder and all notes inside it. This action cannot be undone.";
                }
                const prefix = `${folderToDelete}/`;
                const nestedCount = notes.filter((n) =>
                  n.id.startsWith(prefix),
                ).length;
                if (nestedCount === 0) {
                  return `This will permanently delete the empty folder "${folderToDelete}". This action cannot be undone.`;
                }
                return `This will permanently delete "${folderToDelete}" and ${nestedCount} ${nestedCount === 1 ? "note" : "notes"} inside it. This action cannot be undone.`;
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isDeleting}
              onClick={(e) => {
                e.preventDefault();
                handleDeleteConfirm();
              }}
            >
              {isDeleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Rename note dialog */}
      <FolderNameDialog
        open={renameNoteDialogOpen}
        onOpenChange={setRenameNoteDialogOpen}
        onConfirm={handleRenameNoteConfirm}
        title="Rename Note"
        description="Enter a new title for this note"
        confirmLabel="Rename"
        defaultValue={renameNoteDefaultValue}
        placeholder="Note title"
        itemLabel="Note title"
      />

      {/* Rename folder dialog */}
      <FolderNameDialog
        open={renameDialogOpen}
        onOpenChange={setRenameDialogOpen}
        onConfirm={handleRenameConfirm}
        title="Rename Folder"
        description={
          folderToRename
            ? `Enter a new name for "${folderToRename}"`
            : "Enter a new name for the folder"
        }
        confirmLabel="Rename"
        defaultValue={renameDefaultValue}
      />

      {/* New folder / subfolder dialog */}
      <FolderNameDialog
        open={subfolderDialogOpen}
        onOpenChange={setSubfolderDialogOpen}
        onConfirm={handleSubfolderConfirm}
        title={subfolderParent ? "Create new subfolder" : "Create new folder"}
        description={
          subfolderParent
            ? `Creating inside "${subfolderParent}/"`
            : "Enter a name for your new folder"
        }
        confirmLabel="Create"
      />
    </>
  );
}
