import { useCallback, useMemo, memo, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useNotes } from "../../context/NotesContext";
import { useTheme } from "../../context/ThemeContext";
import { ListItem } from "../ui";
import { cleanTitle, getErrorMessage, joinNotePath } from "../../lib/utils";
import { sortNotesByOrder } from "../../lib/folderTree";
import * as notesService from "../../services/notes";
import { FolderTreeView } from "./FolderTreeView";
import { FolderNameDialog } from "./FolderNameDialog";
import {
  ArrowUpDownIcon,
  CheckIcon,
  ChevronRightIcon,
  PinIcon,
  PencilIcon,
  CopyIcon,
  ColumnsIcon,
  ExternalLinkIcon,
  HashIcon,
  TrashIcon,
} from "../icons";
import type { NoteSortOrder, Settings } from "../../types/note";

const FLAT_SORT_OPTIONS: { value: NoteSortOrder; label: string }[] = [
  { value: "custom", label: "Custom order" },
  { value: "modified", label: "Last edited" },
  { value: "title", label: "Title (A–Z)" },
  { value: "created", label: "Date created" },
];

const menuItemClass =
  "px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2 rounded-sm";

const menuSeparatorClass = "h-px bg-border my-1";

function formatDate(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  const now = new Date();

  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  );
  const startOfYesterday = new Date(startOfToday.getTime() - 86400000);

  if (date >= startOfToday) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  if (date >= startOfYesterday) {
    return "Yesterday";
  }

  const daysAgo =
    Math.floor((startOfToday.getTime() - date.getTime()) / 86400000) + 1;
  if (daysAgo <= 6) {
    return `${daysAgo} days ago`;
  }

  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// Memoized note item component (used in flat list)
interface NoteItemProps {
  id: string;
  title: string;
  preview?: string;
  modified: number;
  isSelected: boolean;
  isPinned: boolean;
  onSelect: (id: string) => void;
  depth?: number;
  showFolderPrefix?: boolean;
}

export const NoteItem = memo(function NoteItem({
  id,
  title,
  preview,
  modified,
  isSelected,
  isPinned,
  onSelect,
  depth,
  showFolderPrefix = true,
}: NoteItemProps) {
  const ref = useRef<HTMLDivElement>(null);
  const handleClick = useCallback(() => onSelect(id), [onSelect, id]);

  useEffect(() => {
    if (isSelected) {
      ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [isSelected]);

  const folder =
    showFolderPrefix && id.includes("/")
      ? id.substring(0, id.lastIndexOf("/"))
      : null;
  const displayPreview = folder
    ? preview
      ? `${folder}/ · ${preview}`
      : `${folder}/`
    : preview;

  return (
    <div
      ref={ref}
      style={depth != null ? { paddingLeft: `${depth * 12}px` } : undefined}
    >
      <ListItem
        title={cleanTitle(title)}
        subtitle={displayPreview}
        meta={formatDate(modified)}
        isSelected={isSelected}
        isPinned={isPinned}
        onClick={handleClick}
      />
    </div>
  );
});

// Note item wrapped with Radix context menu
interface NoteItemWithMenuProps {
  id: string;
  title: string;
  preview?: string;
  modified: number;
  isSelected: boolean;
  isPinned: boolean;
  onSelect: (id: string) => void;
  onPin: (id: string) => Promise<void>;
  onUnpin: (id: string) => Promise<void>;
  onDuplicate: (id: string) => void;
  onRename: (id: string, currentTitle: string) => void;
  onDelete: (id: string) => void;
  onRefreshSettings: () => Promise<void> | void;
}

const NoteItemWithMenu = memo(function NoteItemWithMenu({
  id,
  title,
  preview,
  modified,
  isSelected,
  isPinned,
  onSelect,
  onPin,
  onUnpin,
  onDuplicate,
  onRename,
  onDelete,
  onRefreshSettings,
}: NoteItemWithMenuProps) {
  const handlePin = useCallback(async () => {
    try {
      await (isPinned ? onUnpin(id) : onPin(id));
      await onRefreshSettings();
    } catch (error) {
      console.error("Failed to pin/unpin note:", error);
      toast.error(
        getErrorMessage(
          error,
          isPinned ? "Failed to unpin note" : "Failed to pin note",
        ),
      );
    }
  }, [id, isPinned, onPin, onUnpin, onRefreshSettings]);

  const handleCopyFilepath = useCallback(async () => {
    try {
      const folder = await notesService.getNotesFolder();
      if (folder) {
        const filepath = joinNotePath(folder, id);
        await invoke("copy_to_clipboard", { text: filepath });
        toast.success("Path copied to clipboard");
      }
    } catch (error) {
      console.error("Failed to copy filepath:", error);
      toast.error(getErrorMessage(error, "Failed to copy path"));
    }
  }, [id]);

  const handleOpenInNewWindow = useCallback(() => {
    void notesService.openNoteInNewWindow(id).catch((error) => {
      console.error("Failed to open note in new window:", error);
      toast.error(
        typeof error === "string" ? error : "Failed to open in new window",
      );
    });
  }, [id]);

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div>
          <NoteItem
            id={id}
            title={title}
            preview={preview}
            modified={modified}
            isSelected={isSelected}
            isPinned={isPinned}
            onSelect={onSelect}
          />
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="min-w-44 bg-bg border border-border rounded-md shadow-lg py-1 z-50">
          <ContextMenu.Item className={menuItemClass} onSelect={handlePin}>
            <PinIcon className="w-4 h-4 stroke-[1.6]" />
            {isPinned ? "Unpin" : "Pin"}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() => onRename(id, cleanTitle(title))}
          >
            <PencilIcon className="w-4 h-4 stroke-[1.6]" />
            Rename
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() =>
              void Promise.resolve(onDuplicate(id)).catch((err) => {
                console.error("Failed to duplicate note:", err);
                toast.error(getErrorMessage(err, "Failed to duplicate note"));
              })
            }
          >
            <CopyIcon className="w-4 h-4 stroke-[1.6]" />
            Duplicate
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={() =>
              window.dispatchEvent(
                new CustomEvent("open-split-note", { detail: id }),
              )
            }
          >
            <ColumnsIcon className="w-4 h-4 stroke-[1.6]" />
            Open to the Side
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={handleOpenInNewWindow}
          >
            <ExternalLinkIcon className="w-4 h-4 stroke-[1.6]" />
            Open in New Window
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            onSelect={handleCopyFilepath}
          >
            <CopyIcon className="w-4 h-4 stroke-[1.6]" />
            Copy Path
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item
            className={
              menuItemClass +
              " text-red-500 hover:text-red-500 focus:text-red-500"
            }
            onSelect={() => onDelete(id)}
          >
            <TrashIcon className="w-4 h-4 stroke-[1.6]" />
            Delete
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
});

interface NoteListProps {
  multiSelectedNoteIds: Set<string>;
  setMultiSelectedNoteIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  lastClickedNoteId: string | null;
  setLastClickedNoteId: React.Dispatch<React.SetStateAction<string | null>>;
}

export function NoteList({
  multiSelectedNoteIds,
  setMultiSelectedNoteIds,
  lastClickedNoteId,
  setLastClickedNoteId,
}: NoteListProps) {
  const {
    notes,
    selectedNoteId,
    selectNote,
    deleteNote,
    duplicateNote,
    renameNote,
    pinNote,
    unpinNote,
    isLoading,
    searchQuery,
    searchResults,
    isSearching: isBackendSearching,
    settingsRevision,
    notesFolder,
  } = useNotes();

  const { noteSortOrder, setNoteSortOrder } = useTheme();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tagsCollapsed, setTagsCollapsed] = useState(false);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [noteToRename, setNoteToRename] = useState<string | null>(null);
  const [renameDefaultValue, setRenameDefaultValue] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const handleRenameNote = useCallback(
    (noteId: string, currentTitle: string) => {
      setNoteToRename(noteId);
      setRenameDefaultValue(currentTitle);
      setRenameDialogOpen(true);
    },
    [],
  );

  const handleRenameNoteConfirm = useCallback(
    async (newTitle: string) => {
      if (!noteToRename) return;
      try {
        await renameNote(noteToRename, newTitle);
        setNoteToRename(null);
        setRenameDialogOpen(false);
      } catch (error) {
        console.error("Failed to rename note:", error);
        toast.error(getErrorMessage(error, "Failed to rename note"));
      }
    },
    [noteToRename, renameNote],
  );

  // Load settings only when folder or settingsRevision changes (avoids disk/NAS reads on every autosave)
  useEffect(() => {
    notesService
      .getSettings()
      .then(setSettings)
      .catch((error) => {
        console.error("Failed to load settings:", error);
      });
  }, [settingsRevision, notesFolder]);

  // Calculate pinned note IDs for efficient lookup
  const pinnedIds = useMemo(
    () => new Set(settings?.pinnedNoteIds || []),
    [settings]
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

  const refreshSettings = useCallback(() => {
    return notesService
      .getSettings()
      .then(setSettings)
      .catch((err) => console.error("Failed to refresh settings:", err));
  }, []);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) {
      for (const tag of note.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }, [notes]);

  // Memoize display items to prevent recalculation on every render
  const displayItems = useMemo(() => {
    if (searchQuery.trim()) {
      return searchResults.map((r) => ({
        id: r.id,
        title: r.title,
        preview: r.preview,
        modified: r.modified,
      }));
    }
    return sortNotesByOrder(notes, settings?.noteOrder?.[""], noteSortOrder);
  }, [searchQuery, searchResults, notes, settings?.noteOrder, noteSortOrder]);

  const handleListKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.defaultPrevented) return;
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl?.closest(
          "[data-radix-menu-content], [role='menu'], button, input, textarea, [role='dialog'], [role='alertdialog']",
        )
      ) {
        return;
      }
      if (displayItems.length === 0) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const currentIndex = displayItems.findIndex(
          (item) => item.id === selectedNoteId,
        );
        const nextIndex =
          e.key === "ArrowDown"
            ? currentIndex < displayItems.length - 1
              ? currentIndex + 1
              : 0
            : currentIndex > 0
              ? currentIndex - 1
              : displayItems.length - 1;
        void selectNote(displayItems[nextIndex].id);
      } else if (e.key === "Enter" && selectedNoteId) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("focus-editor"));
      }
    },
    [displayItems, selectedNoteId, selectNote],
  );

  // Listen for focus request from editor (Escape) or sidebar search input (ArrowDown)
  useEffect(() => {
    const handleFocusNoteList = () => {
      containerRef.current?.focus();
      // If user stepped down from search bar and active note isn't in current results, select the first match
      if (
        displayItems.length > 0 &&
        (!selectedNoteId || !displayItems.some((item) => item.id === selectedNoteId))
      ) {
        selectNote(displayItems[0].id);
      }
    };

    window.addEventListener("focus-note-list", handleFocusNoteList);
    return () =>
      window.removeEventListener("focus-note-list", handleFocusNoteList);
  }, [displayItems, selectedNoteId, selectNote]);

  const foldersEnabled = settings?.foldersEnabled !== false;
  const hasSearchQuery = searchQuery.trim().length > 0;

  if (isLoading && notes.length === 0) {
    return (
      <div className="p-4 text-center text-sm text-text-muted select-none">
        Loading…
      </div>
    );
  }

  if (hasSearchQuery && displayItems.length === 0) {
    return (
      <div className="p-4 text-center text-sm text-text-muted select-none">
        {isBackendSearching ? "Searching…" : "No results found"}
      </div>
    );
  }

  // Show folder tree view when folders enabled and not searching —
  // render even with 0 notes so empty folders remain visible and usable
  if (foldersEnabled && !hasSearchQuery) {
    return (
      <FolderTreeView
        pinnedIds={pinnedIds}
        settings={settings}
        multiSelectedNoteIds={multiSelectedNoteIds}
        setMultiSelectedNoteIds={setMultiSelectedNoteIds}
        lastClickedNoteId={lastClickedNoteId}
        setLastClickedNoteId={setLastClickedNoteId}
      />
    );
  }

  if (displayItems.length === 0) {
    return (
      <div className="p-4 text-center text-sm text-text-muted select-none">
        No notes yet
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="listbox"
      aria-label={hasSearchQuery ? "Search results" : "Notes"}
      data-note-list
      onKeyDown={handleListKeyDown}
      className="group/notelist flex flex-col gap-1 p-1.5 outline-none focus-visible:ring-1 focus-visible:ring-accent/40 rounded-md"
    >
      {!hasSearchQuery && (
        <div className="flex items-center justify-between px-2 pt-0.5 pb-1 select-none">
          <span className="text-[11px] font-medium uppercase tracking-wider text-text-muted/75">
            Notes
          </span>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                title="Sort notes"
                aria-label="Sort notes"
                className={`p-1 rounded hover:bg-bg-muted transition-colors cursor-pointer ${
                  noteSortOrder !== "custom"
                    ? "text-accent"
                    : "text-text-muted/70 hover:text-text"
                }`}
              >
                <ArrowUpDownIcon className="w-3.5 h-3.5 stroke-[1.7]" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className="min-w-40 bg-bg border border-border rounded-lg shadow-lg py-1 px-1 z-50"
              >
                {FLAT_SORT_OPTIONS.map((opt) => (
                  <DropdownMenu.Item
                    key={opt.value}
                    onSelect={() => void setNoteSortOrder(opt.value)}
                    className={menuItemClass}
                  >
                    <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                      {noteSortOrder === opt.value && (
                        <CheckIcon className="w-3.5 h-3.5 stroke-[2] text-accent" />
                      )}
                    </span>
                    {opt.label}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      )}
      {displayItems.map((item) => (
        <NoteItemWithMenu
          key={item.id}
          id={item.id}
          title={item.title}
          preview={item.preview}
          modified={item.modified}
          isSelected={selectedNoteId === item.id}
          isPinned={pinnedIds.has(item.id)}
          onSelect={selectNote}
          onPin={pinNote}
          onUnpin={unpinNote}
          onDuplicate={duplicateNote}
          onRename={handleRenameNote}
          onDelete={handleDeleteNote}
          onRefreshSettings={refreshSettings}
        />
      ))}
      {!hasSearchQuery && allTags.length > 0 && (
        <div className="mt-2 pt-2 border-t border-border/60">
          <button
            type="button"
            onClick={() => setTagsCollapsed((v) => !v)}
            className="w-full flex items-center gap-1 px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-text-muted/75 hover:text-text transition-colors cursor-pointer select-none"
          >
            <ChevronRightIcon
              className={`w-3 h-3 stroke-[2] transition-transform ${
                tagsCollapsed ? "" : "rotate-90"
              }`}
            />
            Tags
          </button>
          {!tagsCollapsed && (
            <div className="flex flex-wrap gap-1 px-2 pt-1 pb-1.5">
              {allTags.map(({ tag, count }) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("filter-by-tag", { detail: tag }),
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs bg-bg-muted/70 hover:bg-accent/15 text-text-muted hover:text-accent transition-colors cursor-pointer"
                >
                  <HashIcon className="w-3 h-3 stroke-[1.8]" />
                  <span>{tag}</span>
                  <span className="text-[10px] opacity-65 tabular-nums">
                    {count}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <FolderNameDialog
        open={renameDialogOpen}
        onOpenChange={setRenameDialogOpen}
        onConfirm={handleRenameNoteConfirm}
        title="Rename Note"
        description="Enter a new title for this note"
        confirmLabel="Rename"
        defaultValue={renameDefaultValue}
        placeholder="Note title"
        itemLabel="Note title"
      />
    </div>
  );
}
