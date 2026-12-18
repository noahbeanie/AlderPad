import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragStartEvent,
  type DragOverEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { useNotes } from "../../context/NotesContext";
import { NoteList } from "../notes/NoteList";
import { Footer } from "./Footer";
import { IconButton, Tooltip } from "../ui";
import {
  SearchIcon,
  AddNoteIcon,
  CalendarIcon,
  FolderIcon,
  FolderPlusIcon,
  NoteIcon,
  PencilIcon,
  PanelLeftIcon,
  SettingsIcon,
  ChevronDownIcon,
  DownloadIcon,
  SpinnerIcon,
} from "../icons";
import { isMac } from "../../lib/platform";
import { cleanTitle } from "../../lib/utils";
import { useShortcuts, useTheme } from "../../context/ThemeContext";
import { useUpdates } from "../../context/UpdateContext";
import * as notesService from "../../services/notes";
import { FolderNameDialog } from "../notes/FolderNameDialog";
import {
  loadAllTemplates,
  renderTemplateContent,
  type NoteTemplate,
} from "../../lib/templates";

interface SidebarProps {
  collapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenSearch?: () => void;
  onOpenSettings?: () => void;
  onOpenTemplates?: () => void;
  templatesVersion?: number;
}

export function Sidebar({
  collapsed = false,
  onToggleSidebar,
  onOpenSearch,
  onOpenSettings,
  onOpenTemplates,
  templatesVersion = 0,
}: SidebarProps) {
  const {
    notes,
    createNote,
    createNoteWithContent,
    openDailyNote,
    createFolder,
    deleteNote,
    selectedNoteId,
    moveNote,
    moveFolder,
    reorderNotes,
    reorderPinnedNotes,
    reorderFolders,
    settingsRevision,
  } = useNotes();
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [folderDialogParent, setFolderDialogParent] = useState("");
  const [foldersEnabled, setFoldersEnabled] = useState(true);
  const [dragLabel, setDragLabel] = useState<string | null>(null);
  const [dragType, setDragType] = useState<"note" | "folder">("note");
  const [dragCount, setDragCount] = useState(1);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const [multiSelectedNoteIds, setMultiSelectedNoteIds] = useState<Set<string>>(new Set());
  const [lastClickedNoteId, setLastClickedNoteId] = useState<string | null>(null);
  const { noteSortOrder, setNoteSortOrder } = useTheme();
  const noteSortOrderRef = useRef(noteSortOrder);
  noteSortOrderRef.current = noteSortOrder;
  const multiSelectedRef = useRef(multiSelectedNoteIds) as RefObject<Set<string>>;
  multiSelectedRef.current = multiSelectedNoteIds;
  const hoverExpandTimerRef = useRef<number | null>(null);
  const hoverExpandPathRef = useRef<string | null>(null);

  const clearHoverExpandTimer = useCallback(() => {
    if (hoverExpandTimerRef.current !== null) {
      window.clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
    hoverExpandPathRef.current = null;
  }, []);

  useEffect(() => clearHoverExpandTimer, [clearHoverExpandTimer]);

  // Reset transient drag state if sidebar collapses mid-drag
  useEffect(() => {
    if (!collapsed) return;
    clearHoverExpandTimer();
    setDragLabel(null);
    setDragCount(1);
  }, [collapsed, clearHoverExpandTimer]);

  // dnd-kit: pointer-first collision detection so dropping onto any folder or subfolder
  // lands accurately on the exact item under the cursor instead of being hijacked by nearby centers
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const collisionDetection = useCallback<CollisionDetection>((args) => {
    const pointerHits = pointerWithin(args);
    if (pointerHits.length > 0) {
      const specific = pointerHits.filter((hit) => hit.id !== "drop-root-area");
      if (specific.length > 0) return specific;
      return pointerHits;
    }
    return closestCenter(args);
  }, []);

  // Spring-loaded folder auto-expand while hovering a dragged NOTE over a collapsed folder
  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const activeType = event.active.data.current?.type;
      const overData = event.over?.data.current;
      const folderPath =
        activeType === "note" &&
        overData?.type === "folder" &&
        typeof overData.path === "string"
          ? overData.path
          : "";

      if (!folderPath) {
        clearHoverExpandTimer();
        return;
      }

      if (hoverExpandPathRef.current === folderPath) return;
      clearHoverExpandTimer();
      hoverExpandPathRef.current = folderPath;
      hoverExpandTimerRef.current = window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent("expand-folder", { detail: folderPath }),
        );
        hoverExpandTimerRef.current = null;
      }, 450);
    },
    [clearHoverExpandTimer],
  );

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const data = event.active.data.current;
    if (data?.type === "note") {
      const noteId = data.id as string;
      const found = notesRef.current.find((n) => n.id === noteId);
      const leaf = noteId.includes("/")
        ? noteId.substring(noteId.lastIndexOf("/") + 1)
        : noteId;
      setDragType("note");
      setDragLabel(cleanTitle(found?.title || leaf));

      // Multi-select: only keep multiSelectedNoteIds when dragging an active multi-selection
      const selected = multiSelectedRef.current!;
      if (selected.has(noteId) && selected.size > 1) {
        setDragCount(selected.size);
      } else {
        setMultiSelectedNoteIds(new Set());
        setDragCount(1);
      }
    } else if (data?.type === "folder") {
      const path = data.path as string;
      const name = path.includes("/")
        ? path.substring(path.lastIndexOf("/") + 1)
        : path;
      setDragType("folder");
      setDragLabel(name);
      setDragCount(1);
    }
  }, []);

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      clearHoverExpandTimer();
      setDragLabel(null);
      setDragCount(1);
      const { active, over } = event;
      if (!over) return;

      const activeData = active.data.current;
      const overData = over.data.current;
      if (!activeData || !overData) return;

      try {
        // Case 1: Dragging a note over another note (reorder in same list OR move across folders)
        if (activeData.type === "note" && overData.type === "note") {
          const activeId = activeData.id as string;
          const overId = overData.id as string;
          const activeScope = activeData.scope as string;
          const overScope = overData.scope as string;

          if (activeScope === overScope) {
            if (activeId === overId) return;
            const orderedIds = (overData.orderedIds as string[]) || [];
            const oldIndex = orderedIds.indexOf(activeId);
            const newIndex = orderedIds.indexOf(overId);
            if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
              const nextOrder = arrayMove(orderedIds, oldIndex, newIndex);
              if (activeScope === "__pinned__") {
                await reorderPinnedNotes(nextOrder);
              } else {
                if (noteSortOrderRef.current !== "custom") {
                  await setNoteSortOrder("custom");
                  toast.info("Switched to custom note order", {
                    id: "sort-custom",
                    duration: 1800,
                  });
                }
                await reorderNotes(activeScope, nextOrder);
              }
            }
            return;
          }

          // Cross-folder drop onto a note in a different folder (supports multi-select batch move)
          if (overScope !== "__pinned__") {
            const targetFolder = overScope;
            const selected = multiSelectedRef.current!;
            if (selected.has(activeId) && selected.size > 1) {
              const noteIds = Array.from(selected).filter((id) => {
                const parent = id.includes("/")
                  ? id.substring(0, id.lastIndexOf("/"))
                  : "";
                return parent !== targetFolder;
              });
              if (noteIds.length === 0) return;
              let failures = 0;
              for (const id of noteIds) {
                try {
                  await moveNote(id, targetFolder);
                } catch {
                  failures++;
                }
              }
              if (failures > 0) {
                toast.error(`Failed to move ${failures} note(s)`);
              }
              setMultiSelectedNoteIds(new Set());
            } else {
              const noteParent = activeId.includes("/")
                ? activeId.substring(0, activeId.lastIndexOf("/"))
                : "";
              if (noteParent === targetFolder) return;
              await moveNote(activeId, targetFolder);
              setMultiSelectedNoteIds(new Set());
            }
            if (targetFolder) {
              window.dispatchEvent(
                new CustomEvent("expand-folder", { detail: targetFolder }),
              );
            }
          }
          return;
        }

        // Case 1b: Dragging a folder onto a note moves the folder into that note's parent folder/root
        if (activeData.type === "folder" && overData.type === "note") {
          const overScope = overData.scope as string;
          if (overScope === "__pinned__") return;
          const targetFolder = overScope;
          const folderPath = activeData.path as string;
          if (
            targetFolder === folderPath ||
            targetFolder.startsWith(folderPath + "/")
          ) {
            return;
          }
          const folderParent = folderPath.includes("/")
            ? folderPath.substring(0, folderPath.lastIndexOf("/"))
            : "";
          if (folderParent === targetFolder) return;
          await moveFolder(folderPath, targetFolder);
          if (targetFolder) {
            window.dispatchEvent(
              new CustomEvent("expand-folder", { detail: targetFolder }),
            );
          }
          return;
        }

        // Case 2: Dropping onto a folder or root drop zone
        if (overData.type !== "folder") return;
        const targetFolder = overData.path as string;

        if (activeData.type === "note") {
          const noteId = activeData.id as string;
          const selected = multiSelectedRef.current!;

          // Batch move if multi-selected
          if (selected.has(noteId) && selected.size > 1) {
            const noteIds = Array.from(selected).filter((id) => {
              const parent = id.includes("/")
                ? id.substring(0, id.lastIndexOf("/"))
                : "";
              return parent !== targetFolder;
            });
            if (noteIds.length === 0) return;
            let failures = 0;
            for (const id of noteIds) {
              try {
                await moveNote(id, targetFolder);
              } catch {
                failures++;
              }
            }
            if (failures > 0) {
              toast.error(`Failed to move ${failures} note(s)`);
            }
            setMultiSelectedNoteIds(new Set());
          } else {
            const noteParent = noteId.includes("/")
              ? noteId.substring(0, noteId.lastIndexOf("/"))
              : "";
            if (noteParent === targetFolder) return;
            await moveNote(noteId, targetFolder);
            setMultiSelectedNoteIds(new Set());
          }
        } else if (activeData.type === "folder") {
          const folderPath = activeData.path as string;
          const activeParent =
            typeof activeData.parentPath === "string"
              ? activeData.parentPath
              : folderPath.includes("/")
                ? folderPath.substring(0, folderPath.lastIndexOf("/"))
                : "";
          const overParent =
            typeof overData.parentPath === "string" ? overData.parentPath : null;

          // Reorder sibling folders when dropped onto another folder in the same parent
          if (
            over.id !== "drop-root-area" &&
            overParent !== null &&
            activeParent === overParent
          ) {
            if (folderPath === targetFolder) return;
            const orderedPaths = (overData.orderedPaths as string[]) || [];
            const oldIndex = orderedPaths.indexOf(folderPath);
            const newIndex = orderedPaths.indexOf(targetFolder);
            if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
              const nextOrder = arrayMove(orderedPaths, oldIndex, newIndex);
              await reorderFolders(activeParent, nextOrder);
            }
            return;
          }

          if (
            targetFolder === folderPath ||
            targetFolder.startsWith(folderPath + "/")
          )
            return;
          const folderParent = folderPath.includes("/")
            ? folderPath.substring(0, folderPath.lastIndexOf("/"))
            : "";
          if (folderParent === targetFolder) return;
          await moveFolder(folderPath, targetFolder);
        }

        // Expand target folder so the moved item is visible
        if (targetFolder) {
          window.dispatchEvent(
            new CustomEvent("expand-folder", { detail: targetFolder }),
          );
        }
      } catch (error) {
        console.error("Failed to move item:", error);
        toast.error("Failed to move item");
      }
    },
    [
      clearHoverExpandTimer,
      moveNote,
      moveFolder,
      reorderNotes,
      reorderPinnedNotes,
      reorderFolders,
    ],
  );

  // Load folders setting (defaults to enabled in AlderPad)
  useEffect(() => {
    notesService.getSettings().then((s) => {
      setFoldersEnabled(s.foldersEnabled !== false);
    }).catch((error) => {
      console.error("Failed to load settings:", error);
      setFoldersEnabled(true);
    });
  }, [settingsRevision]);

  // Load templates whenever the dropdown opens or templates change
  useEffect(() => {
    if (plusMenuOpen) {
      loadAllTemplates().then(setTemplates);
    }
  }, [plusMenuOpen, templatesVersion]);

  const handleNewFolder = useCallback(() => {
    if (!foldersEnabled) return;
    const lastSlash = selectedNoteId?.lastIndexOf("/") ?? -1;
    setFolderDialogParent(
      lastSlash > 0 ? selectedNoteId!.substring(0, lastSlash) : "",
    );
    setFolderDialogOpen(true);
  }, [selectedNoteId, foldersEnabled]);

  const handleFolderDialogConfirm = useCallback(
    async (name: string) => {
      try {
        await createFolder(folderDialogParent, name);
        setFolderDialogOpen(false);
      } catch (error) {
        console.error("Failed to create folder:", error);
        toast.error(
          error instanceof Error ? error.message : "Failed to create folder",
        );
      }
    },
    [createFolder, folderDialogParent],
  );

  // Listen for create-new-folder event (from command palette / keyboard shortcut)
  useEffect(() => {
    const handleCreateFolder = () => {
      if (!foldersEnabled) return;
      // Derive parent folder from currently selected note
      const lastSlash = selectedNoteId?.lastIndexOf("/") ?? -1;
      setFolderDialogParent(
        lastSlash > 0 ? selectedNoteId!.substring(0, lastSlash) : "",
      );
      setFolderDialogOpen(true);
    };

    window.addEventListener("create-new-folder", handleCreateFolder);
    return () =>
      window.removeEventListener("create-new-folder", handleCreateFolder);
  }, [selectedNoteId, foldersEnabled]);

  // Always-mounted global delete-note shortcut handler (instant undoable soft-delete)
  useEffect(() => {
    const handleRequestDelete = (event: Event) => {
      const customEvent = event as CustomEvent<string>;
      if (!customEvent.detail) return;
      void deleteNote(customEvent.detail).catch((error) => {
        console.error("Failed to delete note:", error);
        toast.error(
          error instanceof Error ? error.message : "Failed to delete note",
        );
      });
    };

    window.addEventListener("request-delete-note", handleRequestDelete);
    return () =>
      window.removeEventListener("request-delete-note", handleRequestDelete);
  }, [deleteNote]);

  const sharedDialogs = (
    <FolderNameDialog
      open={folderDialogOpen}
      onOpenChange={setFolderDialogOpen}
      onConfirm={handleFolderDialogConfirm}
      title={folderDialogParent ? "Create new subfolder" : "Create new folder"}
      description={
        folderDialogParent
          ? `Creating inside "${folderDialogParent}/"`
          : "Enter a name for your new folder"
      }
      confirmLabel="Create"
    />
  );

  const { getShortcutLabel } = useShortcuts();
  const {
    status: updateStatus,
    hasAvailableUpdate,
    isBannerDismissed,
    updateInfo,
    progress: updateProgress,
    fallbackDownloadOnly,
    triggerUpdate,
  } = useUpdates();
  const sidebarToggleShortcut = getShortcutLabel("toggleSidebar");
  const newNoteShortcut = getShortcutLabel("newNote");
  const dailyNoteShortcut = getShortcutLabel("todayNote");
  const searchShortcut = getShortcutLabel("searchNotes");
  const settingsShortcut = getShortcutLabel("openSettings");

  // Slim collapsed icon rail
  if (collapsed) {
    return (
      <div className="relative w-full h-full bg-bg-secondary border-r border-border flex flex-col items-center select-none">
        {/* Top window drag spacer */}
        {isMac && (
          <div className="h-9 shrink-0 w-full" data-tauri-drag-region />
        )}
        <div
          className={`flex flex-col items-center gap-1.5 w-full px-1.5 pb-2${!isMac ? " pt-2.5" : ""}`}
        >
          <Tooltip content={`Expand sidebar (${sidebarToggleShortcut})`} side="right">
            <button
              type="button"
              onClick={onToggleSidebar}
              className="group/expand relative w-8.5 h-8.5 rounded-lg flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
              aria-label="Expand sidebar"
            >
              <img
                src="/alderpad-icon.png"
                alt="AlderPad"
                className="w-5.5 h-5.5 drop-shadow-xs transition-opacity duration-150 group-hover/expand:opacity-0 group-focus-visible/expand:opacity-0"
              />
              <PanelLeftIcon className="w-4.25 h-4.25 stroke-[1.6] absolute opacity-0 transition-opacity duration-150 group-hover/expand:opacity-100 group-focus-visible/expand:opacity-100" />
            </button>
          </Tooltip>

          <div className="w-5 border-t border-border/70 my-0.5" />

          <Tooltip content={`New note (${newNoteShortcut})`} side="right">
            <button
              type="button"
              onClick={() => createNote()}
              className="w-8.5 h-8.5 rounded-lg flex items-center justify-center text-accent hover:bg-bg-muted transition-colors cursor-pointer"
              aria-label="New note"
            >
              <AddNoteIcon className="w-4.25 h-4.25 stroke-[1.7]" />
            </button>
          </Tooltip>

          <Tooltip content={`Today (${dailyNoteShortcut})`} side="right">
            <button
              type="button"
              onClick={() => openDailyNote()}
              className="w-8.5 h-8.5 rounded-lg flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
              aria-label="Today's daily note"
            >
              <CalendarIcon className="w-4.25 h-4.25 stroke-[1.6]" />
            </button>
          </Tooltip>

          {foldersEnabled && (
            <Tooltip content="New folder" side="right">
              <button
                type="button"
                onClick={handleNewFolder}
                className="w-8.5 h-8.5 rounded-lg flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
                aria-label="New folder"
              >
                <FolderPlusIcon className="w-4.25 h-4.25 stroke-[1.6]" />
              </button>
            </Tooltip>
          )}

          <Tooltip content={`Search notes (${searchShortcut})`} side="right">
            <button
              type="button"
              onClick={() => onOpenSearch?.()}
              className="w-8.5 h-8.5 rounded-lg flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
              aria-label="Search notes"
            >
              <SearchIcon className="w-4.25 h-4.25 stroke-[1.6]" />
            </button>
          </Tooltip>
        </div>

        <div className="flex-1 w-full" data-tauri-drag-region />

        {/* Bottom update + settings buttons aligned with expanded footer */}
        <div className="shrink-0 w-full border-t border-border/70 py-2 flex flex-col items-center gap-1.5">
          {hasAvailableUpdate &&
            updateInfo &&
            (!isBannerDismissed ||
              updateStatus === "downloading" ||
              updateStatus === "installing") && (
              <Tooltip
                content={
                  updateStatus === "installing"
                    ? "Installing update…"
                    : updateStatus === "downloading"
                      ? `Downloading v${updateInfo.version}${updateProgress !== null ? ` (${updateProgress}%)` : "…"}`
                      : fallbackDownloadOnly
                        ? `Download AlderPad v${updateInfo.version}`
                        : `Update available (v${updateInfo.version}) — Click to update`
                }
                side="right"
              >
                <span className="inline-flex">
                  <button
                    type="button"
                    disabled={
                      updateStatus === "downloading" ||
                      updateStatus === "installing"
                    }
                    onClick={() => void triggerUpdate()}
                    aria-label={`Update to AlderPad v${updateInfo.version}`}
                    className="w-8 h-8 rounded-lg flex items-center justify-center bg-accent/12 text-accent border border-accent/25 hover:bg-accent/20 transition-colors cursor-pointer disabled:cursor-default"
                  >
                    {updateStatus === "downloading" ||
                    updateStatus === "installing" ? (
                      <SpinnerIcon className="w-4 h-4 stroke-[1.7] animate-spin" />
                    ) : (
                      <DownloadIcon className="w-4 h-4 stroke-[1.7]" />
                    )}
                  </button>
                </span>
              </Tooltip>
            )}
          <Tooltip
            content={
              hasAvailableUpdate && updateInfo
                ? `Settings — Update v${updateInfo.version} available (${settingsShortcut})`
                : `Settings (${settingsShortcut})`
            }
            side="right"
          >
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label={`Settings (${settingsShortcut})`}
              className="relative w-8 h-8 rounded-lg flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
            >
              <SettingsIcon className="w-4.25 h-4.25 stroke-[1.5]" />
              {hasAvailableUpdate &&
                isBannerDismissed &&
                updateStatus !== "downloading" &&
                updateStatus !== "installing" && (
                <span
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-accent ring-2 ring-bg-secondary"
                  aria-hidden="true"
                />
              )}
            </button>
          </Tooltip>
        </div>
        {sharedDialogs}
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        clearHoverExpandTimer();
        setDragLabel(null);
        setDragCount(1);
      }}
    >
    <div className="relative w-full h-full bg-bg-secondary border-r border-border flex flex-col select-none">
      {/* Top window drag spacer */}
      {isMac && <div className="h-9 shrink-0" data-tauri-drag-region />}

      {/* Brand header + collapse toggle */}
      <div
        className={`flex items-center justify-between px-3 pb-2 shrink-0${!isMac ? " pt-2.5" : ""}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <img
            src="/alderpad-icon.png"
            alt="AlderPad"
            className="w-5.5 h-5.5 shrink-0 drop-shadow-xs"
          />
          <span className="font-semibold text-[14px] tracking-[-0.015em] text-text truncate">
            AlderPad
          </span>
        </div>
        {onToggleSidebar && (
          <IconButton
            onClick={onToggleSidebar}
            title={`Collapse sidebar (${sidebarToggleShortcut})`}
            className="text-text-muted hover:text-text shrink-0"
          >
            <PanelLeftIcon className="w-4.25 h-4.25 stroke-[1.6]" />
          </IconButton>
        )}
      </div>

      {/* Primary full-width action rows */}
      <div className="px-2 pb-2.5 space-y-0.5 shrink-0">
        {/* New Note row with attached Templates / New Folder dropdown */}
        <DropdownMenu.Root open={plusMenuOpen} onOpenChange={setPlusMenuOpen}>
          <div className="group/new flex items-center rounded-lg hover:bg-bg-muted transition-colors">
            <button
              type="button"
              onClick={() => createNote()}
              className="flex-1 flex items-center gap-2.5 px-2.5 h-8.5 text-[13.5px] font-medium text-text/90 hover:text-text cursor-pointer min-w-0"
              title={`New Note (${newNoteShortcut})`}
            >
              <AddNoteIcon className="w-4 h-4 stroke-[1.7] text-accent shrink-0" />
              <span className="truncate flex-1 text-left">New note</span>
              <span className="text-[11px] font-normal text-text-muted/60 opacity-0 group-hover/new:opacity-100 transition-opacity shrink-0">
                {newNoteShortcut}
              </span>
            </button>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                title="New from Template"
                className="w-7 h-8.5 flex items-center justify-center rounded-r-lg text-text-muted/70 hover:text-text hover:bg-bg-emphasis/60 transition-colors cursor-pointer shrink-0"
                aria-label="New note templates"
              >
                <ChevronDownIcon className="w-3.5 h-3.5 stroke-[1.8]" />
              </button>
            </DropdownMenu.Trigger>
          </div>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="min-w-52 bg-bg border border-border rounded-lg shadow-lg py-1 z-50"
              sideOffset={5}
              align="end"
              onCloseAutoFocus={(e) => e.preventDefault()}
            >
              <DropdownMenu.Item
                className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2 rounded-sm mx-1"
                onSelect={() => createNote()}
              >
                <AddNoteIcon className="w-4 h-4 stroke-[1.6]" />
                <span className="flex-1">New Blank Note</span>
                <kbd className="text-xs text-text-muted ml-2">
                  {newNoteShortcut}
                </kbd>
              </DropdownMenu.Item>
              {templates.length > 0 && (
                <>
                  <DropdownMenu.Separator className="h-px bg-border my-1" />
                  <div className="px-3 py-1 text-[11px] font-medium uppercase tracking-wider text-text-muted/70">
                    Templates
                  </div>
                  {templates.map((tpl) => (
                    <DropdownMenu.Item
                      key={tpl.id}
                      className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2 rounded-sm mx-1"
                      onSelect={() =>
                        createNoteWithContent(
                          renderTemplateContent(tpl.content),
                        )
                      }
                    >
                      <NoteIcon className="w-3.75 h-3.75 stroke-[1.5] text-text-muted shrink-0" />
                      <span className="truncate">{tpl.name}</span>
                    </DropdownMenu.Item>
                  ))}
                </>
              )}
              {onOpenTemplates && (
                <>
                  <DropdownMenu.Separator className="h-px bg-border my-1" />
                  <DropdownMenu.Item
                    className="px-3 py-1.5 text-sm text-text-muted hover:text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2 rounded-sm mx-1"
                    onSelect={onOpenTemplates}
                  >
                    <PencilIcon className="w-3.75 h-3.75 stroke-[1.6] shrink-0" />
                    <span>Manage Templates…</span>
                  </DropdownMenu.Item>
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        {/* One-click Today's Daily Note row */}
        <button
          type="button"
          onClick={() => openDailyNote()}
          className="group/today w-full flex items-center gap-2.5 px-2.5 h-8.5 rounded-lg text-[13.5px] text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
          title={`Today's daily note (${dailyNoteShortcut})`}
        >
          <CalendarIcon className="w-4 h-4 stroke-[1.6] shrink-0" />
          <span className="flex-1 text-left truncate">Today</span>
          <span className="text-[11px] text-text-muted/60 opacity-0 group-hover/today:opacity-100 transition-opacity shrink-0">
            {dailyNoteShortcut}
          </span>
        </button>

        {/* Search row — opens centered Search modal without disturbing the sidebar */}
        <button
          type="button"
          onClick={() => onOpenSearch?.()}
          className="group/search w-full flex items-center gap-2.5 px-2.5 h-8.5 rounded-lg text-[13.5px] text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
          title={`Search Notes (${searchShortcut})`}
        >
          <SearchIcon className="w-4 h-4 stroke-[1.6] shrink-0" />
          <span className="flex-1 text-left truncate">Search</span>
          <span className="text-[11px] text-text-muted/60 opacity-0 group-hover/search:opacity-100 transition-opacity shrink-0">
            {searchShortcut}
          </span>
        </button>
      </div>

      <div className="mx-2.5 border-b border-border/60 shrink-0" />

      {/* Scrollable area with Pinned, Folders, and Notes */}
      <div className="flex-1 overflow-y-auto">
        <NoteList
          multiSelectedNoteIds={multiSelectedNoteIds}
          setMultiSelectedNoteIds={setMultiSelectedNoteIds}
          lastClickedNoteId={lastClickedNoteId}
          setLastClickedNoteId={setLastClickedNoteId}
        />
      </div>

      {/* Footer with settings */}
      <Footer onOpenSettings={onOpenSettings} />

      {sharedDialogs}
    </div>

    {/* Drag overlay — floating label while dragging */}
    <DragOverlay>
      {dragLabel && (
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-bg border border-border rounded-lg shadow-lg text-sm text-text">
          {dragType === "folder" ? (
            <FolderIcon className="w-3.5 h-3.5 stroke-[1.6] text-text-muted shrink-0" />
          ) : (
            <NoteIcon className="w-3.5 h-3.5 stroke-[1.6] text-text-muted shrink-0" />
          )}
          <span className="max-w-60 truncate">{dragLabel}</span>
          {dragCount > 1 && (
            <span className="ml-1 px-1.5 py-0.5 bg-accent text-text-inverse text-xs rounded-full leading-none">
              +{dragCount - 1}
            </span>
          )}
        </div>
      )}
    </DragOverlay>
    </DndContext>
  );
}
