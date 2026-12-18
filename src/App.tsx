import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { toast } from "sonner";
import { NotesProvider, useNotes } from "./context/NotesContext";
import { ThemeProvider, useTheme, useShortcuts } from "./context/ThemeContext";
import { UpdateProvider } from "./context/UpdateContext";
import { listen } from "@tauri-apps/api/event";
import { TooltipProvider, Toaster, ErrorBoundary } from "./components/ui";
import { Sidebar } from "./components/layout/Sidebar";
import { SidebarResizeHandle } from "./components/layout/SidebarResizeHandle";
import {
  SIDEBAR_DEFAULT_PX,
  SIDEBAR_RAIL_MAC_PX,
  SIDEBAR_RAIL_PX,
} from "./lib/sidebar";
import { Editor, type TemplateModeData } from "./components/editor/Editor";
import { SplitEditorPane } from "./components/editor/SplitEditorPane";
import type { Editor as TiptapEditor } from "@tiptap/react";
import { FolderPicker } from "./components/layout/FolderPicker";
import { CommandPalette } from "./components/command-palette/CommandPalette";
import { SearchModal } from "./components/search/SearchModal";
import { TemplatesModal } from "./components/templates/TemplatesModal";
import { SpinnerIcon } from "./components/icons";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isMac, isWindows } from "./lib/platform";
import { matchesShortcut } from "./lib/shortcuts";
import { flushAllEditors } from "./lib/utils";
import { saveTemplate, type NoteTemplate } from "./lib/templates";
import type { SettingsTab } from "./components/settings";

const SettingsPage = lazy(() =>
  import("./components/settings").then((m) => ({ default: m.SettingsPage })),
);
const KeyboardShortcutsModal = lazy(() =>
  import("./components/shortcuts/KeyboardShortcutsModal").then((m) => ({
    default: m.KeyboardShortcutsModal,
  })),
);
const PreviewApp = lazy(() =>
  import("./components/preview/PreviewApp").then((m) => ({
    default: m.PreviewApp,
  })),
);

// Detect preview mode from URL search params
function getWindowMode(): {
  isPreview: boolean;
  previewFile: string | null;
} {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get("mode");
  const file = params.get("file");
  return {
    isPreview: mode === "preview" && !!file,
    previewFile: file,
  };
}

type ViewState = "notes" | "settings";

function AppContent() {
  const {
    notesFolder,
    isLoading,
    createNote,
    openDailyNote,
    duplicateNote,
    notes,
    selectedNoteId,
    selectNote,
    goBack,
    goForward,
    reloadCurrentNote,
    refreshNotes,
    currentNote,
    syncNotesFolder,
  } = useNotes();
  const { interfaceZoom, setInterfaceZoom, reloadSettings } = useTheme();
  const { getShortcut } = useShortcuts();
  const interfaceZoomRef = useRef(interfaceZoom);
  interfaceZoomRef.current = interfaceZoom;
  const currentNoteRef = useRef(currentNote);
  currentNoteRef.current = currentNote;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [initialSearchTag, setInitialSearchTag] = useState<string | null>(null);
  const [splitNoteId, setSplitNoteId] = useState<string | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<NoteTemplate | null>(
    null,
  );
  const editingTemplateRef = useRef<NoteTemplate | null>(editingTemplate);
  editingTemplateRef.current = editingTemplate;
  const [templatesVersion, setTemplatesVersion] = useState(0);
  const prevSelectedNoteIdRef = useRef<string | null>(selectedNoteId);

  // If the user selects/creates a note while editing a template, smoothly exit template mode
  useEffect(() => {
    if (
      editingTemplate &&
      selectedNoteId !== prevSelectedNoteIdRef.current &&
      selectedNoteId !== null
    ) {
      setEditingTemplate(null);
    }
    prevSelectedNoteIdRef.current = selectedNoteId;
  }, [selectedNoteId, editingTemplate]);

  const templateModeData = useMemo<TemplateModeData | undefined>(() => {
    if (!editingTemplate) return undefined;
    return {
      id: editingTemplate.id,
      name: editingTemplate.name,
      content: editingTemplate.content,
      save: async (content: string) => {
        const saved = await saveTemplate(
          editingTemplate.name,
          content,
          editingTemplate.id,
        );
        editingTemplateRef.current = saved;
        setEditingTemplate(saved);
        setTemplatesVersion((v) => v + 1);
      },
      rename: async (newName: string) => {
        const latest = editingTemplateRef.current ?? editingTemplate;
        try {
          const saved = await saveTemplate(
            newName,
            latest.content,
            latest.id,
          );
          editingTemplateRef.current = saved;
          setEditingTemplate(saved);
          setTemplatesVersion((v) => v + 1);
          toast.success(`Template renamed to "${saved.name}"`);
        } catch (err) {
          toast.error(
            typeof err === "string" ? err : "Failed to rename template",
          );
          throw err;
        }
      },
      onDone: () => {
        setEditingTemplate(null);
        setTemplatesVersion((v) => v + 1);
      },
    };
  }, [editingTemplate]);
  const [view, setView] = useState<ViewState>("notes");
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    SettingsTab | undefined
  >(undefined);
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const sidebarBeforeFocusRef = useRef(true);
  const sidebarVisibleRef = useRef(sidebarVisible);
  sidebarVisibleRef.current = sidebarVisible;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const viewRef = useRef(view);
  viewRef.current = view;
  const editorRef = useRef<TiptapEditor | null>(null);

  // Exit focus mode automatically if the active note is cleared (e.g. deleted)
  useEffect(() => {
    if (!selectedNoteId && focusModeRef.current) {
      setFocusMode(false);
      setSidebarVisible(sidebarBeforeFocusRef.current);
    }
  }, [selectedNoteId]);

  // Listen for set-notes-folder event from CLI (alderpad .)
  // Placed here in AppContent where both NotesContext and ThemeContext are available
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen<string>("set-notes-folder", async (event) => {
      await flushAllEditors();
      setEditingTemplate(null);
      setSplitNoteId(null);
      if (focusModeRef.current) {
        setFocusMode(false);
        setSidebarVisible(sidebarBeforeFocusRef.current);
      }
      await syncNotesFolder(event.payload);
      await reloadSettings();
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [syncNotesFolder, reloadSettings]);

  const toggleSidebar = useCallback(() => {
    setSidebarVisible((prev) => !prev);
  }, []);

  // Listen for inline #tag clicks, sidebar tag clicks, and "Open to the Side"
  useEffect(() => {
    const onFilterByTag = (e: Event) => {
      const tag = (e as CustomEvent<string>).detail;
      if (!tag) return;
      setPaletteOpen(false);
      setInitialSearchTag(tag);
      setView("notes");
      setSearchOpen(true);
    };
    const onOpenSplitNote = (e: Event) => {
      const noteId = (e as CustomEvent<string>).detail;
      if (!noteId) return;
      if (noteId === currentNoteRef.current?.id) {
        toast.info("That note is already open in the main editor", {
          id: "split-same-note",
          duration: 2000,
        });
        return;
      }
      setView("notes");
      if (focusModeRef.current) {
        setFocusMode(false);
        setSidebarVisible(sidebarBeforeFocusRef.current);
      }
      setSplitNoteId(noteId);
    };
    const onNoteIdChanged = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          oldId?: string;
          newId?: string;
          oldPrefix?: string;
          newPrefix?: string;
        }>
      ).detail;
      if (!detail) return;
      setSplitNoteId((prev) => {
        if (!prev) return prev;
        if (detail.oldId && detail.newId && prev === detail.oldId) {
          return detail.newId;
        }
        if (
          detail.oldPrefix &&
          detail.newPrefix &&
          prev.startsWith(detail.oldPrefix)
        ) {
          return `${detail.newPrefix}${prev.slice(detail.oldPrefix.length)}`;
        }
        return prev;
      });
    };
    window.addEventListener("filter-by-tag", onFilterByTag);
    window.addEventListener("open-split-note", onOpenSplitNote);
    window.addEventListener("note-id-changed", onNoteIdChanged);
    return () => {
      window.removeEventListener("filter-by-tag", onFilterByTag);
      window.removeEventListener("open-split-note", onOpenSplitNote);
      window.removeEventListener("note-id-changed", onNoteIdChanged);
    };
  }, []);

  // Close split pane if its note was deleted or the folder changed
  useEffect(() => {
    setSplitNoteId(null);
  }, [notesFolder]);

  useEffect(() => {
    if (!splitNoteId || isLoading) return;
    if (!notes.some((n) => n.id === splitNoteId)) {
      setSplitNoteId(null);
    }
  }, [notes, splitNoteId, isLoading]);

  const handleOpenSearch = useCallback(() => {
    setPaletteOpen(false);
    setInitialSearchTag(null);
    setSearchOpen(true);
  }, []);

  const handleCloseSearch = useCallback(() => {
    setSearchOpen(false);
    setInitialSearchTag(null);
    editorRef.current?.commands.focus();
  }, []);

  const toggleSplitView = useCallback(() => {
    setSplitNoteId((prev) => {
      if (prev) return null;
      const other = notes.find((n) => n.id !== selectedNoteId);
      if (!other) {
        toast.info("Open or create another note to compare side by side", {
          id: "split-need-two",
          duration: 2200,
        });
        return null;
      }
      return other.id;
    });
  }, [notes, selectedNoteId]);

  const toggleFocusMode = useCallback(() => {
    const currentlyFocused = focusModeRef.current;
    // Don't enter focus mode without a selected note
    if (!currentlyFocused && !selectedNoteId) return;
    if (!currentlyFocused) {
      sidebarBeforeFocusRef.current = sidebarVisibleRef.current;
      setFocusMode(true);
    } else {
      setFocusMode(false);
      setSidebarVisible(sidebarBeforeFocusRef.current);
    }
  }, [selectedNoteId]);

  const toggleSettings = useCallback(() => {
    setSettingsInitialTab(undefined);
    setPaletteOpen(false);
    setSearchOpen(false);
    setInitialSearchTag(null);
    setTemplatesOpen(false);
    setShortcutsOpen(false);
    setView((prev) => (prev === "settings" ? "notes" : "settings"));
  }, []);

  const openShortcutsSettings = useCallback(() => {
    setShortcutsOpen(false);
    setSettingsInitialTab("shortcuts");
    setView("settings");
  }, []);

  const closeSettings = useCallback(() => {
    setSettingsInitialTab(undefined);
    setView("notes");
  }, []);

  // Note list items for keyboard navigation
  const displayItems = notes;

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isLoading || !notesFolder) return;
      // Never fire global shortcuts while the user is recording a custom shortcut
      if (document.querySelector("[data-shortcut-recording='true']")) {
        return;
      }

      const target = e.target as HTMLElement;
      const isInEditor = !!target.closest(".ProseMirror");
      const isInSplitEditor = !!target.closest("[data-split-pane]");
      const isInInput =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        (target.isContentEditable && !isInEditor);
      const isInButton =
        target.tagName === "BUTTON" || !!target.closest("button, a[href]");
      const isInMenu = !!target.closest(
        "[role='menu'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [data-radix-menu-content]",
      );
      const isAnyModalOpen =
        paletteOpen ||
        searchOpen ||
        templatesOpen ||
        shortcutsOpen ||
        !!target.closest("[role='dialog'], [role='alertdialog']") ||
        !!document.querySelector(
          "[role='alertdialog'][data-state='open'], [role='dialog'][aria-modal='true']",
        );
      // Use live TipTap document emptiness rather than stale persisted currentNote.content
      // (which stays "" until the 500ms autosave debounce fires)
      const isEditorEmpty =
        isInEditor &&
        !isInSplitEditor &&
        (editorRef.current
          ? editorRef.current.isEmpty
          : currentNoteRef.current?.content.trim() === "");

      // Open / toggle settings (works everywhere, including settings)
      if (matchesShortcut(e, getShortcut("openSettings"))) {
        e.preventDefault();
        toggleSettings();
        return;
      }

      // Zoom in (works everywhere, including settings)
      if (matchesShortcut(e, getShortcut("zoomIn"))) {
        e.preventDefault();
        const newZoom = Math.round(Math.min(interfaceZoomRef.current + 0.05, 1.5) * 20) / 20;
        interfaceZoomRef.current = newZoom;
        setInterfaceZoom(newZoom);
        toast(`Zoom ${Math.round(newZoom * 100)}%`, { id: "zoom", duration: 1500 });
        return;
      }

      // Zoom out (works everywhere, including settings)
      if (matchesShortcut(e, getShortcut("zoomOut"))) {
        e.preventDefault();
        const newZoom = Math.round(Math.max(interfaceZoomRef.current - 0.05, 0.7) * 20) / 20;
        interfaceZoomRef.current = newZoom;
        setInterfaceZoom(newZoom);
        toast(`Zoom ${Math.round(newZoom * 100)}%`, { id: "zoom", duration: 1500 });
        return;
      }

      // Reset zoom (works everywhere, including settings)
      if (matchesShortcut(e, getShortcut("zoomReset"))) {
        e.preventDefault();
        interfaceZoomRef.current = 1.0;
        setInterfaceZoom(1.0);
        toast("Zoom 100%", { id: "zoom", duration: 1500 });
        return;
      }

      // Block all other shortcuts when in settings view or while a modal/menu is open
      if (view === "settings" || isAnyModalOpen || isInMenu) {
        return;
      }

      // Back / Forward note history
      if (matchesShortcut(e, getShortcut("navigateBack"))) {
        e.preventDefault();
        void goBack();
        return;
      }
      if (matchesShortcut(e, getShortcut("navigateForward"))) {
        e.preventDefault();
        void goForward();
        return;
      }

      // Toggle focus mode
      if (matchesShortcut(e, getShortcut("focusMode"))) {
        e.preventDefault();
        toggleFocusMode();
        return;
      }

      // Toggle markdown source mode
      if (matchesShortcut(e, getShortcut("toggleSourceMode"))) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("toggle-source-mode"));
        return;
      }

      // Escape exits focus mode when not in editor or an input
      const isInSourceEditor = !!target.closest("[data-source-editor]");
      if (
        e.key === "Escape" &&
        focusMode &&
        !isInEditor &&
        !isInSourceEditor &&
        !isInInput &&
        !e.defaultPrevented
      ) {
        e.preventDefault();
        toggleFocusMode();
        return;
      }

      // Keep Tab inside the rich-text editor so pressing Tab in a paragraph
      // doesn't jump focus out of the note; allow normal Tab navigation everywhere else
      if (e.key === "Tab" && isInEditor) {
        e.preventDefault();
        return;
      }

      // Open command palette
      if (matchesShortcut(e, getShortcut("commandPalette"))) {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }

      // Print / Export PDF
      if (matchesShortcut(e, getShortcut("printNote"))) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("print-note"));
        return;
      }

      // Open keyboard shortcuts modal
      if (matchesShortcut(e, getShortcut("openShortcuts"))) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      // Open centered search modal (also triggered by Find in Note when on the empty main screen)
      if (
        matchesShortcut(e, getShortcut("searchNotes")) ||
        (!selectedNoteId && matchesShortcut(e, getShortcut("findInNote")))
      ) {
        e.preventDefault();
        handleOpenSearch();
        return;
      }

      // Toggle sidebar
      if (matchesShortcut(e, getShortcut("toggleSidebar"))) {
        e.preventDefault();
        toggleSidebar();
        return;
      }

      // New note
      if (matchesShortcut(e, getShortcut("newNote"))) {
        e.preventDefault();
        createNote();
        return;
      }

      // Open today's daily note
      if (matchesShortcut(e, getShortcut("todayNote"))) {
        e.preventDefault();
        void openDailyNote();
        return;
      }

      // Delete current note (note list focused, or editor on truly empty note)
      if (
        selectedNoteId &&
        !isInInput &&
        !isInButton &&
        !isInSplitEditor &&
        (e.key === "Delete" ||
          (e.key === "Backspace" && (e.metaKey || e.ctrlKey))) &&
        (!isInEditor || isEditorEmpty)
      ) {
        e.preventDefault();
        window.dispatchEvent(
          new CustomEvent("request-delete-note", { detail: selectedNoteId }),
        );
        return;
      }

      // Duplicate current note
      if (
        matchesShortcut(e, getShortcut("duplicateNote")) &&
        !isInEditor &&
        !isInInput &&
        selectedNoteId
      ) {
        e.preventDefault();
        duplicateNote(selectedNoteId);
        return;
      }

      // Reload current note (pull external changes)
      if (matchesShortcut(e, getShortcut("reloadNote"))) {
        e.preventDefault();
        reloadCurrentNote();
        return;
      }

      // Arrow keys for note navigation
      // Skip if folder tree view, flat note list, or any open dropdown/menu is handling its own navigation
      const isInFolderTree = !!(e.target as HTMLElement).closest(
        "[data-folder-tree], [data-note-list]",
      );
      if (
        displayItems.length > 0 &&
        (e.key === "ArrowDown" || e.key === "ArrowUp") &&
        ((!isInEditor && !isInInput && !isInButton) || isEditorEmpty) &&
        !isInFolderTree &&
        !isInSplitEditor
      ) {
        e.preventDefault();
        const currentIndex = displayItems.findIndex(
          (n) => n.id === selectedNoteId,
        );
        let newIndex: number;

        if (e.key === "ArrowDown") {
          newIndex =
            currentIndex < displayItems.length - 1 ? currentIndex + 1 : 0;
        } else {
          newIndex =
            currentIndex > 0 ? currentIndex - 1 : displayItems.length - 1;
        }

        selectNote(displayItems[newIndex].id);
        window.dispatchEvent(new CustomEvent("focus-note-list"));
        return;
      }

      // Enter to focus editor (never hijack focused buttons or links)
      if (
        e.key === "Enter" &&
        selectedNoteId &&
        !isInEditor &&
        !isInInput &&
        !isInButton
      ) {
        e.preventDefault();
        const editor = document.querySelector(".ProseMirror") as HTMLElement;
        if (editor) {
          editor.focus();
        }
        return;
      }

      // Escape to blur editor and go back to note list
      if (e.key === "Escape" && isInEditor) {
        e.preventDefault();
        (target as HTMLElement).blur();
        // Focus the note list for keyboard navigation
        window.dispatchEvent(new CustomEvent("focus-note-list"));
        return;
      }
    };

    // Disable right-click context menu except in editor
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // Allow context menu in editor (prose class), inputs, and note list sidebar
      const isInEditor =
        target.closest(".prose") || target.closest(".ProseMirror");
      const isInput =
        target.tagName === "INPUT" || target.tagName === "TEXTAREA";
      const isInNoteList = target.closest("[data-note-list]");
      if (!isInEditor && !isInput && !isInNoteList) {
        e.preventDefault();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("contextmenu", handleContextMenu);

    // Hardware mouse Back / Forward buttons (buttons 3 and 4)
    const handleMouseUp = (e: MouseEvent) => {
      if (view !== "notes") return;
      if (e.button === 3) {
        e.preventDefault();
        void goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        void goForward();
      }
    };
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("contextmenu", handleContextMenu);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [
    isLoading,
    notesFolder,
    createNote,
    openDailyNote,
    duplicateNote,
    displayItems,
    reloadCurrentNote,
    selectedNoteId,
    selectNote,
    goBack,
    goForward,
    toggleSettings,
    toggleSidebar,
    toggleFocusMode,
    focusMode,
    paletteOpen,
    searchOpen,
    templatesOpen,
    shortcutsOpen,
    view,
    setInterfaceZoom,
    getShortcut,
  ]);

  const handleClosePalette = useCallback(() => {
    setPaletteOpen(false);
    requestAnimationFrame(() => {
      if (
        viewRef.current === "notes" &&
        currentNoteRef.current &&
        !editorRef.current?.isDestroyed &&
        !document.querySelector('[role="dialog"], [role="menu"], [data-radix-menu-content]')
      ) {
        editorRef.current?.commands.focus();
      }
    });
  }, []);

  if (isLoading) {
    return (
      <div className="h-full min-h-0 flex items-center justify-center bg-bg-secondary">
        <div className="text-text-muted/70 text-sm flex items-center gap-1.5 font-medium">
          <SpinnerIcon className="w-4.5 h-4.5 stroke-[1.5] animate-spin" />
          Initializing AlderPad…
        </div>
      </div>
    );
  }

  if (!notesFolder) {
    return <FolderPicker />;
  }

  return (
    <>
      <div className="h-full min-h-0 flex bg-bg text-text overflow-hidden">
        {view === "settings" ? (
          <Suspense
            fallback={<div className="h-full w-full bg-bg" />}
          >
            <SettingsPage
              onBack={closeSettings}
              initialTab={settingsInitialTab}
              onOpenTemplates={() => {
                closeSettings();
                setTemplatesOpen(true);
              }}
            />
          </Suspense>
        ) : (
          <>
            <div
              data-sidebar
              style={{
                width: focusMode
                  ? 0
                  : !sidebarVisible
                    ? `${isMac ? SIDEBAR_RAIL_MAC_PX : SIDEBAR_RAIL_PX}px`
                    : `var(--sidebar-width, ${SIDEBAR_DEFAULT_PX}px)`,
              }}
              className={`relative shrink-0 transition-[width,opacity,transform] duration-200 ease-out overflow-hidden ${focusMode ? "opacity-0 -translate-x-4 pointer-events-none" : "max-w-[calc(100vw-240px)] opacity-100 translate-x-0"}`}
            >
              <Sidebar
                collapsed={!sidebarVisible}
                onToggleSidebar={toggleSidebar}
                onOpenSearch={handleOpenSearch}
                onOpenSettings={toggleSettings}
                onOpenTemplates={() => setTemplatesOpen(true)}
                templatesVersion={templatesVersion}
              />
              {sidebarVisible && !focusMode && <SidebarResizeHandle />}
            </div>
            <ErrorBoundary
              scope="editor"
              resetKey={editingTemplate ? `tpl:${editingTemplate.id}` : selectedNoteId}
              onReset={() => void reloadCurrentNote()}
            >
              <Editor
                onToggleSidebar={toggleSidebar}
                sidebarVisible={sidebarVisible}
                focusMode={focusMode}
                onToggleFocusMode={toggleFocusMode}
                splitOpen={Boolean(splitNoteId && !focusMode)}
                onToggleSplit={toggleSplitView}
                templateMode={templateModeData}
                onEditorReady={(editor) => {
                  editorRef.current = editor;
                }}
              />
            </ErrorBoundary>
            {splitNoteId && !focusMode && (
              <ErrorBoundary
                scope="editor"
                resetKey={`split:${splitNoteId}`}
                onReset={() => setSplitNoteId(null)}
              >
                <SplitEditorPane
                  key={splitNoteId}
                  noteId={splitNoteId}
                  onNoteIdChange={setSplitNoteId}
                  onClose={() => setSplitNoteId(null)}
                  onNoteSaved={refreshNotes}
                />
              </ErrorBoundary>
            )}
          </>
        )}
      </div>

      {/* Backdrop for command palette */}
      {paletteOpen && (
        <div
          className="fixed inset-0 bg-black/45 dark:bg-black/65 backdrop-blur-xs z-40 animate-fade-in print:hidden"
          onClick={handleClosePalette}
        />
      )}

      {shortcutsOpen && (
        <Suspense fallback={null}>
          <KeyboardShortcutsModal
            open={shortcutsOpen}
            onClose={() => setShortcutsOpen(false)}
            onCustomize={openShortcutsSettings}
          />
        </Suspense>
      )}

      <SearchModal
        open={searchOpen}
        onClose={handleCloseSearch}
        initialTag={initialSearchTag}
      />

      <TemplatesModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onEditTemplate={(tpl) => {
          setView("notes");
          setEditingTemplate(tpl);
        }}
        onTemplatesChanged={() => setTemplatesVersion((v) => v + 1)}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={handleClosePalette}
        onOpenSettings={toggleSettings}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenTemplates={() => setTemplatesOpen(true)}
        focusMode={focusMode}
        onToggleFocusMode={toggleFocusMode}
        editorRef={editorRef}
      />
    </>
  );
}

function WindowCloseShortcut() {
  const { getShortcut } = useShortcuts();
  const isFlushingCloseRef = useRef(false);

  // Flush pending debounced saves across all mounted editors before closing the window
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    const win = getCurrentWindow();
    win
      .onCloseRequested(async (event) => {
        if (isFlushingCloseRef.current) return;
        event.preventDefault();
        isFlushingCloseRef.current = true;
        try {
          await flushAllEditors();
        } finally {
          await win.close().catch(console.error);
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("[data-shortcut-recording='true']")) {
        return;
      }
      if (matchesShortcut(e, getShortcut("closeWindow"))) {
        e.preventDefault();
        getCurrentWindow().close().catch(console.error);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [getShortcut]);

  return null;
}

function App() {
  const { isPreview, previewFile } = useMemo(getWindowMode, []);

  // Add platform class for OS-specific styling (e.g., keyboard shortcuts)
  useEffect(() => {
    const os = isMac ? "mac" : isWindows ? "windows" : "linux";
    document.documentElement.classList.add(`platform-${os}`);
  }, []);

  // Preview mode: lightweight editor without sidebar or search
  // Note: URLSearchParams.get("file") already percent-decodes once; do NOT double-decode
  if (isPreview && previewFile) {
    return (
      <ErrorBoundary scope="app">
        <ThemeProvider>
          <WindowCloseShortcut />
          <Toaster />
          <TooltipProvider delayDuration={250} skipDelayDuration={250} disableHoverableContent>
            <Suspense
              fallback={<div className="h-full w-full bg-bg" />}
            >
              <PreviewApp filePath={previewFile} />
            </Suspense>
          </TooltipProvider>
        </ThemeProvider>
      </ErrorBoundary>
    );
  }

  // Folder mode: full app with sidebar, search, etc.
  return (
    <ErrorBoundary scope="app">
      <ThemeProvider>
        <WindowCloseShortcut />
        <Toaster />
        <TooltipProvider delayDuration={250} skipDelayDuration={250} disableHoverableContent>
          <UpdateProvider>
            <NotesProvider>
              <AppContent />
            </NotesProvider>
          </UpdateProvider>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
