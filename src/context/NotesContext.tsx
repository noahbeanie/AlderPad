import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";
import type { Note, NoteMetadata } from "../types/note";
import * as notesService from "../services/notes";
import type { SearchResult } from "../services/notes";
import { cleanTitle, flushAllEditors, getErrorMessage } from "../lib/utils";
import { createSaveQueue } from "../lib/saveQueue";
import { replaceNoteHeading } from "../lib/wikilinks";
import { formatToday } from "../lib/templates";

// Separate contexts to prevent unnecessary re-renders
// Data context: changes frequently, only subscribed by components that need the data
interface NotesDataContextValue {
  notes: NoteMetadata[];
  selectedNoteId: string | null;
  currentNote: Note | null;
  notesFolder: string | null;
  isLoading: boolean;
  error: string | null;
  searchQuery: string;
  searchResults: SearchResult[];
  isSearching: boolean;
  hasExternalChanges: boolean;
  reloadVersion: number;
  settingsRevision: number;
  canGoBack: boolean;
  canGoForward: boolean;
}

// Actions context: stable references, rarely causes re-renders
interface NotesActionsContextValue {
  selectNote: (id: string) => Promise<void>;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  createNote: () => Promise<void>;
  createNoteWithContent: (content: string, targetFolder?: string) => Promise<void>;
  openDailyNote: () => Promise<void>;
  consumePendingNewNote: (id: string) => boolean;
  saveNote: (content: string, noteId?: string) => Promise<Note | null>;
  deleteNote: (id: string) => Promise<void>;
  restoreTrashedNote: (trashId: string, restorePin?: boolean) => Promise<void>;
  duplicateNote: (id: string) => Promise<void>;
  renameNote: (id: string, newTitle: string) => Promise<void>;
  refreshNotes: () => Promise<void>;
  reloadCurrentNote: () => Promise<void>;
  setNotesFolder: (path: string) => Promise<void>;
  syncNotesFolder: (path: string) => Promise<void>;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
  pinNote: (id: string) => Promise<void>;
  unpinNote: (id: string) => Promise<void>;
  pinFolder: (path: string) => Promise<void>;
  unpinFolder: (path: string) => Promise<void>;
  reorderNotes: (folderPath: string, orderedIds: string[]) => Promise<void>;
  reorderPinnedNotes: (orderedIds: string[]) => Promise<void>;
  reorderFolders: (parentPath: string, orderedPaths: string[]) => Promise<void>;
  createNoteInFolder: (folderPath: string) => Promise<void>;
  createFolder: (parentPath: string, name: string) => Promise<void>;
  deleteFolder: (path: string) => Promise<void>;
  renameFolder: (oldPath: string, newName: string) => Promise<void>;
  moveNote: (id: string, targetFolder: string) => Promise<void>;
  moveFolder: (path: string, targetParent: string) => Promise<void>;
}

const NotesDataContext = createContext<NotesDataContextValue | null>(null);
const NotesActionsContext = createContext<NotesActionsContextValue | null>(null);

export function NotesProvider({ children }: { children: ReactNode }) {
  const [notes, setNotes] = useState<NoteMetadata[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [currentNote, setCurrentNote] = useState<Note | null>(null);
  const [notesFolder, setNotesFolderState] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasExternalChanges, setHasExternalChanges] = useState(false);
  // Increments when user manually refreshes, so Editor knows to reload content
  const [reloadVersion, setReloadVersion] = useState(0);
  // Increments whenever pin/settings state changes so sidebar refreshes immediately
  const [settingsRevision, setSettingsRevision] = useState(0);

  // Back / Forward navigation history stack
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const navigatingHistoryRef = useRef<boolean>(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);

  const syncHistoryFlags = useCallback(() => {
    setCanGoBack(historyIndexRef.current > 0);
    setCanGoForward(
      historyIndexRef.current >= 0 &&
        historyIndexRef.current < historyRef.current.length - 1,
    );
  }, []);

  const remapHistoryId = useCallback((oldId: string, newId: string) => {
    if (oldId === newId) return;
    historyRef.current = historyRef.current.map((id) =>
      id === oldId ? newId : id,
    );
    window.dispatchEvent(
      new CustomEvent("note-id-changed", { detail: { oldId, newId } }),
    );
  }, []);

  const remapHistoryPrefix = useCallback(
    (oldPrefix: string, newPrefix: string) => {
      if (oldPrefix === newPrefix) return;
      historyRef.current = historyRef.current.map((id) =>
        id.startsWith(oldPrefix)
          ? `${newPrefix}${id.slice(oldPrefix.length)}`
          : id,
      );
      window.dispatchEvent(
        new CustomEvent("note-id-changed", {
          detail: { oldPrefix, newPrefix },
        }),
      );
    },
    [],
  );

  // Track recently saved/moved note IDs with expiry timestamps so overlapping saves/moves
  // never race with uncoordinated setTimeout deletes
  const recentlySavedRef = useRef<Map<string, number>>(new Map());
  const markRecentlySaved = useCallback((id: string, ttlMs = 2000) => {
    recentlySavedRef.current.set(id, Date.now() + ttlMs);
  }, []);
  const isRecentlySaved = useCallback((id: string) => {
    const expiresAt = recentlySavedRef.current.get(id);
    if (!expiresAt) return false;
    if (Date.now() > expiresAt) {
      recentlySavedRef.current.delete(id);
      return false;
    }
    return true;
  }, []);
  // Track pending refresh timeout to debounce refreshes during rapid saves
  const refreshTimeoutRef = useRef<number | null>(null);
  // Per-session serialized save queue (prevents overlapping saves from duplicating or conflicting)
  const saveQueueRef = useRef(createSaveQueue());
  // Ref to access selectedNoteId in file watcher without re-registering listener
  const selectedNoteIdRef = useRef<string | null>(null);
  selectedNoteIdRef.current = selectedNoteId;
  // Ref to access currentNote without stale closures during overlapping saves
  const currentNoteRef = useRef<Note | null>(null);
  currentNoteRef.current = currentNote;
  // Ref to access notes in search callback without re-creating it on every notes change
  const notesRef = useRef<NoteMetadata[]>([]);
  notesRef.current = notes;
  // Monotonic counter to ignore stale async note selection responses.
  const selectRequestIdRef = useRef(0);
  // Monotonic counter to ignore stale async search responses
  const searchRequestIdRef = useRef(0);
  // Tracks the ID of a newly created note so Editor can focus its title.
  const pendingNewNoteIdRef = useRef<string | null>(null);

  const refreshNotes = useCallback(async () => {
    if (!notesFolder) return;
    try {
      const notesList = await notesService.listNotes();
      setNotes(notesList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load notes");
    }
  }, [notesFolder]);

  // Debounced refresh - coalesces rapid saves into a single refresh
  const scheduleRefresh = useCallback(() => {
    if (refreshTimeoutRef.current) {
      clearTimeout(refreshTimeoutRef.current);
    }
    refreshTimeoutRef.current = window.setTimeout(() => {
      refreshTimeoutRef.current = null;
      refreshNotes();
    }, 300);
  }, [refreshNotes]);

  const notesFolderRef = useRef<string | null>(null);
  notesFolderRef.current = notesFolder;

  const persistLastNoteId = useCallback((id: string | null) => {
    const folder = notesFolderRef.current;
    if (!folder) return;
    try {
      const key = `alderpad:lastNote:${folder}`;
      if (id) {
        localStorage.setItem(key, id);
      } else {
        localStorage.removeItem(key);
      }
    } catch {
      // ignore localStorage errors
    }
  }, []);

  const selectNote = useCallback(async (id: string) => {
    const requestId = ++selectRequestIdRef.current;
    try {
      if (pendingNewNoteIdRef.current !== id) {
        pendingNewNoteIdRef.current = null;
      }
      // Set selected ID immediately for responsive UI (and sync ref for rapid goBack/goForward)
      selectedNoteIdRef.current = id;
      setSelectedNoteId(id);
      persistLastNoteId(id);
      setHasExternalChanges(false);
      // Expand parent folders so the note is visible in the tree
      const lastSlash = id.lastIndexOf("/");
      if (lastSlash > 0) {
        window.dispatchEvent(
          new CustomEvent("expand-folder", {
            detail: id.substring(0, lastSlash),
          }),
        );
      }
      const note = await notesService.readNote(id);
      if (requestId !== selectRequestIdRef.current) return;
      currentNoteRef.current = note;
      setCurrentNote(note);
    } catch (err) {
      if (requestId !== selectRequestIdRef.current) return;
      setError(getErrorMessage(err, "Failed to load note"));
    }
  }, []);

  // Track navigation history whenever selectedNoteId changes
  useEffect(() => {
    if (!selectedNoteId) return;
    if (navigatingHistoryRef.current) {
      navigatingHistoryRef.current = false;
      syncHistoryFlags();
      return;
    }
    const current = historyRef.current[historyIndexRef.current];
    if (current === selectedNoteId) {
      syncHistoryFlags();
      return;
    }
    const nextHistory = historyRef.current.slice(0, historyIndexRef.current + 1);
    nextHistory.push(selectedNoteId);
    if (nextHistory.length > 50) {
      nextHistory.shift();
    }
    historyRef.current = nextHistory;
    historyIndexRef.current = nextHistory.length - 1;
    syncHistoryFlags();
  }, [selectedNoteId, syncHistoryFlags]);

  // Reset history and save rename map when switching notes folders
  useEffect(() => {
    historyRef.current = [];
    historyIndexRef.current = -1;
    saveQueueRef.current.reset();
    setCanGoBack(false);
    setCanGoForward(false);
  }, [notesFolder]);

  const goBack = useCallback(async () => {
    const existingIds = new Set(notesRef.current.map((n) => n.id));
    let idx = historyIndexRef.current - 1;
    while (idx >= 0) {
      const candidate = historyRef.current[idx];
      if (existingIds.has(candidate) && candidate !== selectedNoteIdRef.current) {
        historyIndexRef.current = idx;
        navigatingHistoryRef.current = true;
        syncHistoryFlags();
        await selectNote(candidate);
        return;
      }
      idx -= 1;
    }
    // No reachable back entry left
    historyRef.current = historyRef.current.slice(
      Math.max(0, historyIndexRef.current),
    );
    historyIndexRef.current = historyRef.current.length > 0 ? 0 : -1;
    syncHistoryFlags();
  }, [selectNote, syncHistoryFlags]);

  const goForward = useCallback(async () => {
    const existingIds = new Set(notesRef.current.map((n) => n.id));
    let idx = historyIndexRef.current + 1;
    while (idx < historyRef.current.length) {
      const candidate = historyRef.current[idx];
      if (existingIds.has(candidate) && candidate !== selectedNoteIdRef.current) {
        historyIndexRef.current = idx;
        navigatingHistoryRef.current = true;
        syncHistoryFlags();
        await selectNote(candidate);
        return;
      }
      idx += 1;
    }
    historyRef.current = historyRef.current.slice(
      0,
      historyIndexRef.current + 1,
    );
    syncHistoryFlags();
  }, [selectNote, syncHistoryFlags]);

  const reloadCurrentNote = useCallback(async () => {
    const targetId = selectedNoteIdRef.current;
    if (!targetId) return;
    const reqId = ++selectRequestIdRef.current;
    try {
      const note = await notesService.readNote(targetId);
      if (selectRequestIdRef.current !== reqId) return;
      setCurrentNote(note);
      setHasExternalChanges(false);
      setReloadVersion((v) => v + 1);
    } catch (err) {
      if (selectRequestIdRef.current === reqId) {
        setError(err instanceof Error ? err.message : "Failed to reload note");
      }
    }
  }, []);

  const prependNoteToOrder = useCallback(async (noteId: string) => {
    try {
      const lastSlash = noteId.lastIndexOf("/");
      const folderKey = lastSlash > 0 ? noteId.substring(0, lastSlash) : "";
      const currentSettings = await notesService.getSettings();
      const existingOrder = currentSettings.noteOrder?.[folderKey];
      if (!existingOrder) return;
      const nextList = [noteId, ...existingOrder.filter((id) => id !== noteId)];
      await notesService.updateSettings({
        ...currentSettings,
        noteOrder: {
          ...currentSettings.noteOrder,
          [folderKey]: nextList,
        },
      });
      setSettingsRevision((v) => v + 1);
    } catch {
      // Non-fatal: unindexed notes still sort to top by default
    }
  }, []);

  const createNote = useCallback(async () => {
    try {
      // New notes from global actions are always created uncategorized at root;
      // folder-specific creation uses createNoteInFolder, and Daily notes use openDailyNote.
      const note = await notesService.createNote(undefined);
      selectRequestIdRef.current += 1;
      pendingNewNoteIdRef.current = note.id;
      // Mark as recently saved to ignore file-change events from our own creation
      markRecentlySaved(note.id);
      await prependNoteToOrder(note.id);
      await refreshNotes();
      setCurrentNote(note);
      setSelectedNoteId(note.id);
      persistLastNoteId(note.id);
      // Clear search when creating a new note
      setSearchQuery("");
      setSearchResults([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create note");
    }
  }, [refreshNotes, persistLastNoteId, prependNoteToOrder, markRecentlySaved]);

  const createNoteWithContent = useCallback(
    async (content: string, explicitFolder?: string) => {
      try {
        // Only place into a folder when explicitly requested; default to root (uncategorized)
        const targetFolder = explicitFolder || undefined;
        const blank = await notesService.createNote(targetFolder);
        markRecentlySaved(blank.id);
        const saved = await notesService.saveNote(blank.id, content);
        markRecentlySaved(saved.id);
        selectRequestIdRef.current += 1;
        pendingNewNoteIdRef.current = saved.id;
        await prependNoteToOrder(saved.id);
        await refreshNotes();
        setCurrentNote(saved);
        setSelectedNoteId(saved.id);
        persistLastNoteId(saved.id);
        setSearchQuery("");
        setSearchResults([]);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to create note from template",
        );
      }
    },
    [refreshNotes, persistLastNoteId, prependNoteToOrder, markRecentlySaved],
  );

  const consumePendingNewNote = useCallback((id: string) => {
    if (pendingNewNoteIdRef.current !== id) {
      pendingNewNoteIdRef.current = null;
      return false;
    }
    pendingNewNoteIdRef.current = null;
    return true;
  }, []);

  const saveNote = useCallback(
    async (content: string, noteId?: string): Promise<Note | null> => {
      const requestedId = noteId || currentNoteRef.current?.id;
      if (!requestedId) return null;

      return saveQueueRef.current.enqueue(requestedId, async (savingNoteId) => {
        let updatedId: string | null = null;

        try {
          // Mark this note as recently saved to ignore file-change events from our own save
          markRecentlySaved(savingNoteId);

          // Read the latest currentNoteRef *inside* the serialized queue so overlapping saves
          // always see the updated `modified` timestamp from the previous save.
          const liveCurrent = currentNoteRef.current;
          const expectedModified =
            liveCurrent?.id === savingNoteId ? liveCurrent.modified : undefined;
          const updated = await notesService.saveNote(
            savingNoteId,
            content,
            expectedModified,
          );
          updatedId = updated.id;
          // Refresh TTL after async save finishes (protects slow SMB/kio-fuse mounts)
          markRecentlySaved(savingNoteId);
          markRecentlySaved(updated.id);

          // Update active note state immediately before settings transfer so UI never points at a deleted ID
          if (selectedNoteIdRef.current === savingNoteId) {
            selectedNoteIdRef.current = updated.id;
            currentNoteRef.current = updated;
            setHasExternalChanges(false);
            setCurrentNote(updated);
            setSelectedNoteId(updated.id);
            persistLastNoteId(updated.id);
          }

          // If the note was renamed (ID changed), remap history, search results, pin & order
          if (updated.id !== savingNoteId) {
            remapHistoryId(savingNoteId, updated.id);
            setSearchResults((prev) =>
              prev.map((r) =>
                r.id === savingNoteId
                  ? { ...r, id: updated.id, title: updated.title, modified: updated.modified }
                  : r,
              ),
            );

            try {
              const lastSlash = savingNoteId.lastIndexOf("/");
              const folderKey = lastSlash > 0 ? savingNoteId.substring(0, lastSlash) : "";
              let changed = false;
              await notesService.patchSettings((currentSettings) => {
                const pinnedIds = currentSettings.pinnedNoteIds || [];
                const hasPin = pinnedIds.includes(savingNoteId);
                const folderOrder = currentSettings.noteOrder?.[folderKey];
                const hasOrder = !!folderOrder?.includes(savingNoteId);
                if (!hasPin && !hasOrder) return currentSettings;
                changed = true;
                return {
                  ...currentSettings,
                  ...(hasPin
                    ? {
                        pinnedNoteIds: pinnedIds.map((id) =>
                          id === savingNoteId ? updated.id : id,
                        ),
                      }
                    : {}),
                  ...(hasOrder && folderOrder
                    ? {
                        noteOrder: {
                          ...currentSettings.noteOrder,
                          [folderKey]: folderOrder.map((id) =>
                            id === savingNoteId ? updated.id : id,
                          ),
                        },
                      }
                    : {}),
                };
              });
              if (changed) {
                setSettingsRevision((v) => v + 1);
              }
            } catch (settingsErr) {
              console.error("Failed to transfer pin/order on rename:", settingsErr);
            }
          }

          // Schedule refresh with debounce - avoids blocking typing during rapid saves
          scheduleRefresh();
          return { result: updated, nextId: updated.id };
        } catch (err) {
          setError(getErrorMessage(err, "Failed to save note"));
          // Clean up immediately on error to avoid leaving stale entries
          recentlySavedRef.current.delete(savingNoteId);
          if (updatedId) recentlySavedRef.current.delete(updatedId);
          return { result: null };
        }
      });
    },
    [scheduleRefresh, persistLastNoteId, markRecentlySaved, remapHistoryId]
  );

  const restoreTrashedNote = useCallback(
    async (trashId: string, restorePin = false) => {
      try {
        const restored = await notesService.restoreTrashedNote(trashId);
        markRecentlySaved(restored.id);
        selectRequestIdRef.current += 1;

        if (restorePin) {
          const currentSettings = await notesService.getSettings();
          const pinnedIds = currentSettings.pinnedNoteIds || [];
          if (!pinnedIds.includes(restored.id)) {
            await notesService.updateSettings({
              ...currentSettings,
              pinnedNoteIds: [...pinnedIds, restored.id],
            });
          }
        }

        await refreshNotes();
        setSettingsRevision((v) => v + 1);
        setCurrentNote(restored);
        setSelectedNoteId(restored.id);
        persistLastNoteId(restored.id);

        const lastSlash = restored.id.lastIndexOf("/");
        if (lastSlash > 0) {
          window.dispatchEvent(
            new CustomEvent("expand-folder", {
              detail: restored.id.substring(0, lastSlash),
            }),
          );
        }
        toast.success(`Restored "${cleanTitle(restored.title)}"`);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : String(err || "Failed to restore note");
        setError(msg);
        toast.error(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [refreshNotes, persistLastNoteId, markRecentlySaved],
  );

  const openDailyNote = useCallback(async () => {
    try {
      const { note, created } = await notesService.openOrCreateDailyNote(
        formatToday(),
      );
      selectRequestIdRef.current += 1;
      if (created) {
        markRecentlySaved(note.id);
        await prependNoteToOrder(note.id);
        await refreshNotes();
        setSettingsRevision((v) => v + 1);
      }
      setCurrentNote(note);
      setSelectedNoteId(note.id);
      persistLastNoteId(note.id);
      setSearchQuery("");
      setSearchResults([]);
      setHasExternalChanges(false);

      const lastSlash = note.id.lastIndexOf("/");
      if (lastSlash > 0) {
        window.dispatchEvent(
          new CustomEvent("expand-folder", {
            detail: note.id.substring(0, lastSlash),
          }),
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : String(err || "Failed to open today's note");
      setError(msg);
      toast.error(msg);
    }
  }, [refreshNotes, prependNoteToOrder, persistLastNoteId, markRecentlySaved]);

  const deleteNote = useCallback(
    async (id: string) => {
      try {
        markRecentlySaved(id);
        const trashed = await notesService.deleteNote(id);

        // Clean up pinned status and custom note order for deleted note
        const currentSettings = await notesService.getSettings();
        const pinnedIds = currentSettings.pinnedNoteIds || [];
        const hasPin = pinnedIds.includes(id);
        const lastSlash = id.lastIndexOf("/");
        const folderKey = lastSlash > 0 ? id.substring(0, lastSlash) : "";
        const folderOrder = currentSettings.noteOrder?.[folderKey];
        const hasOrder = !!folderOrder?.includes(id);
        if (hasPin || hasOrder) {
          const updatedSettings = {
            ...currentSettings,
            ...(hasPin
              ? { pinnedNoteIds: pinnedIds.filter((pinId) => pinId !== id) }
              : {}),
            ...(hasOrder && folderOrder
              ? {
                  noteOrder: {
                    ...currentSettings.noteOrder,
                    [folderKey]: folderOrder.filter((itemId) => itemId !== id),
                  },
                }
              : {}),
          };
          await notesService.updateSettings(updatedSettings);
          setSettingsRevision((v) => v + 1);
        }

        // Prune deleted note from active search results so no stale ghost row stays clickable
        setSearchResults((prev) => prev.filter((r) => r.id !== id));

        // Only clear selection if we're deleting the currently selected note
        if (selectedNoteIdRef.current === id) {
          setCurrentNote(null);
          setSelectedNoteId(null);
          persistLastNoteId(null);
        }
        await refreshNotes();

        toast(`Deleted "${cleanTitle(trashed.title)}"`, {
          duration: 6000,
          action: {
            label: "Undo",
            onClick: () => {
              void restoreTrashedNote(trashed.trashId, hasPin);
            },
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || "Failed to delete note");
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [refreshNotes, persistLastNoteId, markRecentlySaved, restoreTrashedNote]
  );

  const duplicateNote = useCallback(
    async (id: string) => {
      try {
        const newNote = await notesService.duplicateNote(id);
        selectRequestIdRef.current += 1;
        // Mark as recently saved to ignore file-change events from our own creation
        markRecentlySaved(newNote.id);
        await prependNoteToOrder(newNote.id);
        await refreshNotes();
        setCurrentNote(newNote);
        setSelectedNoteId(newNote.id);
        persistLastNoteId(newNote.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || "Failed to duplicate note");
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [refreshNotes, prependNoteToOrder, persistLastNoteId, markRecentlySaved]
  );

  const renameNote = useCallback(
    async (id: string, newTitle: string) => {
      const trimmed = newTitle.trim();
      if (!trimmed) return;
      // Flush any buffered editor edits first so rename never reads stale disk content
      await flushAllEditors();
      const existing = await notesService.readNote(id);
      const updatedContent = replaceNoteHeading(existing.content, trimmed);
      if (updatedContent === existing.content) return;
      const saved = await saveNote(updatedContent, id);
      if (!saved) {
        throw new Error("Failed to rename note");
      }
      if (selectedNoteIdRef.current === saved.id) {
        setReloadVersion((v) => v + 1);
      }
    },
    [saveNote]
  );

  const pinNote = useCallback(
    async (id: string) => {
      try {
        const currentSettings = await notesService.getSettings();
        const pinnedIds = currentSettings.pinnedNoteIds || [];

        if (!pinnedIds.includes(id)) {
          const updatedSettings = {
            ...currentSettings,
            pinnedNoteIds: [...pinnedIds, id],
          };
          await notesService.updateSettings(updatedSettings);
          setSettingsRevision((v) => v + 1);
          await refreshNotes();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to pin note");
      }
    },
    [refreshNotes]
  );

  const unpinNote = useCallback(
    async (id: string) => {
      try {
        const currentSettings = await notesService.getSettings();
        const pinnedIds = currentSettings.pinnedNoteIds || [];

        const updatedSettings = {
          ...currentSettings,
          pinnedNoteIds: pinnedIds.filter((pinId) => pinId !== id),
        };
        await notesService.updateSettings(updatedSettings);
        setSettingsRevision((v) => v + 1);
        await refreshNotes();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to unpin note");
      }
    },
    [refreshNotes]
  );

  const pinFolder = useCallback(async (path: string) => {
    try {
      const currentSettings = await notesService.getSettings();
      const pinnedFolders = currentSettings.pinnedFolderPaths || [];

      if (!pinnedFolders.includes(path)) {
        const updatedSettings = {
          ...currentSettings,
          pinnedFolderPaths: [...pinnedFolders, path],
        };
        await notesService.updateSettings(updatedSettings);
        setSettingsRevision((v) => v + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pin folder");
    }
  }, []);

  const unpinFolder = useCallback(async (path: string) => {
    try {
      const currentSettings = await notesService.getSettings();
      const pinnedFolders = currentSettings.pinnedFolderPaths || [];

      const updatedSettings = {
        ...currentSettings,
        pinnedFolderPaths: pinnedFolders.filter((p) => p !== path),
      };
      await notesService.updateSettings(updatedSettings);
      setSettingsRevision((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unpin folder");
    }
  }, []);

  const reorderNotes = useCallback(
    async (folderPath: string, orderedIds: string[]) => {
      try {
        await notesService.patchSettings((currentSettings) => ({
          ...currentSettings,
          noteOrder: {
            ...(currentSettings.noteOrder || {}),
            [folderPath]: orderedIds,
          },
        }));
        setSettingsRevision((v) => v + 1);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to reorder notes");
      }
    },
    [],
  );

  const reorderPinnedNotes = useCallback(async (orderedIds: string[]) => {
    try {
      const currentSettings = await notesService.getSettings();
      const updatedSettings = {
        ...currentSettings,
        pinnedNoteIds: orderedIds,
      };
      await notesService.updateSettings(updatedSettings);
      setSettingsRevision((v) => v + 1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to reorder pinned notes",
      );
    }
  }, []);

  const reorderFolders = useCallback(
    async (parentPath: string, orderedPaths: string[]) => {
      try {
        const currentSettings = await notesService.getSettings();
        const updatedSettings = {
          ...currentSettings,
          folderOrder: {
            ...(currentSettings.folderOrder || {}),
            [parentPath]: orderedPaths,
          },
        };
        await notesService.updateSettings(updatedSettings);
        setSettingsRevision((v) => v + 1);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to reorder folders",
        );
      }
    },
    [],
  );

  const createNoteInFolder = useCallback(
    async (folderPath: string) => {
      try {
        const note = await notesService.createNote(folderPath);
        selectRequestIdRef.current += 1;
        pendingNewNoteIdRef.current = note.id;
        markRecentlySaved(note.id);
        await prependNoteToOrder(note.id);
        await refreshNotes();
        setCurrentNote(note);
        setSelectedNoteId(note.id);
        persistLastNoteId(note.id);
        setSearchQuery("");
        setSearchResults([]);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to create note"
        );
      }
    },
    [refreshNotes, prependNoteToOrder, persistLastNoteId, markRecentlySaved]
  );

  const createFolderAction = useCallback(
    async (parentPath: string, name: string) => {
      try {
        const fullPath = parentPath ? `${parentPath}/${name}` : name;
        await notesService.createFolder(fullPath);
        await refreshNotes();
        setSettingsRevision((v) => v + 1);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : String(err || "Failed to create folder");
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [refreshNotes]
  );

  const deleteFolderAction = useCallback(
    async (path: string) => {
      try {
        await notesService.deleteFolder(path);
        const prefix = path + "/";
        setSearchResults((prev) => prev.filter((r) => !r.id.startsWith(prefix)));
        // If the selected note was inside the deleted folder, clear selection outside updater
        if (selectedNoteIdRef.current?.startsWith(prefix)) {
          selectedNoteIdRef.current = null;
          currentNoteRef.current = null;
          setSelectedNoteId(null);
          setCurrentNote(null);
          persistLastNoteId(null);
        }
        await refreshNotes();
        setSettingsRevision((v) => v + 1);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : String(err || "Failed to delete folder");
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [refreshNotes, persistLastNoteId]
  );

  const renameFolderAction = useCallback(
    async (oldPath: string, newName: string) => {
      try {
        const sanitizedName = newName
          .replace(/[/\\:*?"<>|]/g, "-")
          .trim();
        const lastSlash = oldPath.lastIndexOf("/");
        const newPath =
          lastSlash >= 0
            ? `${oldPath.substring(0, lastSlash)}/${sanitizedName}`
            : sanitizedName;
        const oldPrefix = oldPath + "/";
        const newPrefix = newPath + "/";

        // Mark notes inside the folder as recently saved so rename doesn't fire false external-change alarms
        for (const n of notesRef.current) {
          if (n.id.startsWith(oldPrefix)) {
            markRecentlySaved(n.id);
            markRecentlySaved(newPrefix + n.id.substring(oldPrefix.length));
          }
        }

        await notesService.renameFolder(oldPath, newName);
        remapHistoryPrefix(oldPrefix, newPrefix);
        setSearchResults((prev) =>
          prev.map((r) =>
            r.id.startsWith(oldPrefix)
              ? { ...r, id: newPrefix + r.id.substring(oldPrefix.length) }
              : r,
          ),
        );

        const prevId = selectedNoteIdRef.current;
        if (prevId && prevId.startsWith(oldPrefix)) {
          const newId = newPrefix + prevId.substring(oldPrefix.length);
          const requestId = ++selectRequestIdRef.current;
          selectedNoteIdRef.current = newId;
          setSelectedNoteId(newId);
          persistLastNoteId(newId);
          setHasExternalChanges(false);
          try {
            const note = await notesService.readNote(newId);
            if (selectRequestIdRef.current === requestId) {
              currentNoteRef.current = note;
              setCurrentNote(note);
            }
          } catch (err) {
            setError(getErrorMessage(err, "Failed to read renamed note"));
          }
        }

        await refreshNotes();
        setSettingsRevision((v) => v + 1);
      } catch (err) {
        const msg = getErrorMessage(err, "Failed to rename folder");
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [refreshNotes, persistLastNoteId, markRecentlySaved, remapHistoryPrefix]
  );

  const moveNoteAction = useCallback(
    async (id: string, targetFolder: string) => {
      try {
        markRecentlySaved(id);
        const newId = await notesService.moveNote(id, targetFolder);
        markRecentlySaved(newId);
        remapHistoryId(id, newId);
        setSearchResults((prev) =>
          prev.map((r) => (r.id === id ? { ...r, id: newId } : r)),
        );

        if (selectedNoteIdRef.current === id) {
          const requestId = ++selectRequestIdRef.current;
          selectedNoteIdRef.current = newId;
          setSelectedNoteId(newId);
          persistLastNoteId(newId);
          setHasExternalChanges(false);
          try {
            const note = await notesService.readNote(newId);
            if (selectRequestIdRef.current === requestId) {
              currentNoteRef.current = note;
              setCurrentNote(note);
            }
          } catch (err) {
            setError(getErrorMessage(err, "Failed to read moved note"));
          }
        }

        await refreshNotes();
        setSettingsRevision((v) => v + 1);
      } catch (err) {
        const msg = getErrorMessage(err, "Failed to move note");
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [refreshNotes, persistLastNoteId, markRecentlySaved, remapHistoryId]
  );

  const moveFolderAction = useCallback(
    async (path: string, targetParent: string) => {
      try {
        const folderName = path.includes("/")
          ? path.substring(path.lastIndexOf("/") + 1)
          : path;
        const newPath = targetParent
          ? `${targetParent}/${folderName}`
          : folderName;
        const oldPrefix = path + "/";
        const newPrefix = newPath + "/";

        for (const n of notesRef.current) {
          if (n.id.startsWith(oldPrefix)) {
            markRecentlySaved(n.id);
            markRecentlySaved(newPrefix + n.id.substring(oldPrefix.length));
          }
        }

        await notesService.moveFolder(path, targetParent);
        remapHistoryPrefix(oldPrefix, newPrefix);
        setSearchResults((prev) =>
          prev.map((r) =>
            r.id.startsWith(oldPrefix)
              ? { ...r, id: newPrefix + r.id.substring(oldPrefix.length) }
              : r,
          ),
        );

        const prevId = selectedNoteIdRef.current;
        if (prevId && prevId.startsWith(oldPrefix)) {
          const newId = newPrefix + prevId.substring(oldPrefix.length);
          const requestId = ++selectRequestIdRef.current;
          selectedNoteIdRef.current = newId;
          setSelectedNoteId(newId);
          persistLastNoteId(newId);
          setHasExternalChanges(false);
          try {
            const note = await notesService.readNote(newId);
            if (selectRequestIdRef.current === requestId) {
              currentNoteRef.current = note;
              setCurrentNote(note);
            }
          } catch (err) {
            setError(getErrorMessage(err, "Failed to read moved note"));
          }
        }

        await refreshNotes();
        setSettingsRevision((v) => v + 1);
      } catch (err) {
        const msg = getErrorMessage(err, "Failed to move folder");
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [refreshNotes, persistLastNoteId, markRecentlySaved, remapHistoryPrefix]
  );

  const setNotesFolder = useCallback(async (path: string) => {
    try {
      // Flush pending edits into the current folder before switching the backend vault root
      await flushAllEditors();
      await notesService.setNotesFolder(path);
      // Read back the canonical resolved/mounted local path (e.g. expanded '~' or kio-fuse mount)
      const resolvedPath = (await notesService.getNotesFolder()) || path;
      selectRequestIdRef.current += 1;
      searchRequestIdRef.current += 1;
      // Clear previous folder's open note & search state so autosave can never overwrite across folders
      setSelectedNoteId(null);
      setCurrentNote(null);
      setSearchQuery("");
      setSearchResults([]);
      setIsSearching(false);
      setHasExternalChanges(false);
      setNotesFolderState(resolvedPath);
      notesFolderRef.current = resolvedPath;
      setSettingsRevision((v) => v + 1);
      // Load notes and auto-open the last viewed note (or the Welcome note on a fresh folder)
      const notesList = await notesService.listNotes();
      setNotes(notesList);
      try {
        const lastId = localStorage.getItem(`alderpad:lastNote:${resolvedPath}`);
        const initialId =
          lastId && notesList.some((n) => n.id === lastId)
            ? lastId
            : notesList.some((n) => n.id === "Welcome to AlderPad")
              ? "Welcome to AlderPad"
              : null;
        if (initialId) {
          const initialNote = await notesService.readNote(initialId);
          setSelectedNoteId(initialId);
          setCurrentNote(initialNote);
        }
      } catch {
        // Ignore auto-open failure
      }
      // Start file watcher after setting folder (non-fatal on network mounts)
      await notesService.startFileWatcher().catch(() => {});
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : String(err || "Failed to set notes folder");
      setError(msg);
      throw new Error(msg);
    }
  }, []);

  // Update local state only (backend already initialized the folder).
  // Used when the CLI sets the notes folder and emits an event.
  const syncNotesFolder = useCallback(async (path: string) => {
    try {
      selectRequestIdRef.current += 1;
      searchRequestIdRef.current += 1;
      setNotesFolderState(path);
      notesFolderRef.current = path;
      setSelectedNoteId(null);
      setCurrentNote(null);
      setSearchQuery("");
      setSearchResults([]);
      setIsSearching(false);
      setHasExternalChanges(false);
      const notesList = await notesService.listNotes();
      setNotes(notesList);
      setSettingsRevision((v) => v + 1);
      await notesService.startFileWatcher().catch(() => {});
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to sync notes folder"
      );
    }
  }, []);

  const search = useCallback(async (query: string) => {
    const requestId = ++searchRequestIdRef.current;
    setSearchQuery(query);

    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    const queryLower = trimmedQuery.toLowerCase();
    // Instant local results for responsive UX while full-text search runs.
    const instantResults: SearchResult[] = notesRef.current
      .filter(
        (note) =>
          note.title.toLowerCase().includes(queryLower) ||
          note.preview.toLowerCase().includes(queryLower),
      )
      .slice(0, 20)
      .map((note) => ({
        id: note.id,
        title: note.title,
        preview: note.preview,
        modified: note.modified,
        score: 0,
      }));

    // Show instant local matches immediately; clear stale results if none match.
    setSearchResults(instantResults);

    setIsSearching(true);
    try {
      const results = await notesService.searchNotes(trimmedQuery);
      if (requestId !== searchRequestIdRef.current) return;
      if (results.length === 0) {
        // If neither backend nor instant matches found, clear results only now
        // (after async search settles) to avoid transient empty states.
        setSearchResults(instantResults);
      } else {
        // Merge backend + instant results, deduping by note id.
        const merged = [...results];
        const seen = new Set(results.map((result) => result.id));
        for (const result of instantResults) {
          if (!seen.has(result.id)) {
            merged.push(result);
          }
        }
        setSearchResults(merged);
      }
    } catch (err) {
      console.error("Search failed:", err);
    }
    if (requestId !== searchRequestIdRef.current) return;
    setIsSearching(false);
  }, []);

  const clearSearch = useCallback(() => {
    searchRequestIdRef.current += 1;
    setSearchQuery("");
    setSearchResults([]);
    setIsSearching(false);
  }, []);

  // Load initial state
  useEffect(() => {
    async function init() {
      try {
        const folder = await notesService.getNotesFolder();
        setNotesFolderState(folder);
        notesFolderRef.current = folder;
        if (folder) {
          const notesList = await notesService.listNotes();
          setNotes(notesList);
          // Reopen the exact note the user was last working on (or the Welcome note on first launch)
          try {
            const lastId = localStorage.getItem(`alderpad:lastNote:${folder}`);
            const initialId =
              lastId && notesList.some((n) => n.id === lastId)
                ? lastId
                : !lastId && notesList.some((n) => n.id === "Welcome to AlderPad")
                  ? "Welcome to AlderPad"
                  : null;
            if (initialId) {
              const lastNote = await notesService.readNote(initialId);
              setSelectedNoteId(initialId);
              setCurrentNote(lastNote);
            }
          } catch {
            // Ignore restore failure
          }
          // Start file watcher (best-effort — network/SMB mounts may not support watching)
          await notesService.startFileWatcher().catch(() => {});
        }
      } catch (err) {
        setError(getErrorMessage(err, "Failed to initialize"));
      } finally {
        setIsLoading(false);
      }
    }
    init();
  }, []);

  // Listen for file change events and notify if current note changed externally
  useEffect(() => {
    let isCancelled = false;
    let unlisten: (() => void) | undefined;

    listen<{ changed_ids: string[] }>("file-change", (event) => {
      // Don't process if effect was cleaned up
      if (isCancelled) return;

      const changedIds = event.payload.changed_ids || [];

      // Directory-only external changes emit empty changed_ids — refresh sidebar/folders
      if (changedIds.length === 0) {
        refreshNotes();
        setSettingsRevision((v) => v + 1);
        return;
      }

      // Filter out notes we recently saved/moved ourselves
      const externalChanges = changedIds.filter((id) => !isRecentlySaved(id));

      // Only refresh if there are external changes
      if (externalChanges.length > 0) {
        refreshNotes();

        // If the currently selected note was changed externally, set flag (don't auto-reload)
        const currentId = selectedNoteIdRef.current;
        if (currentId && externalChanges.includes(currentId)) {
          setHasExternalChanges(true);
        }
      }
    }).then((fn) => {
      if (isCancelled) {
        // Effect was cleaned up before listener registered, clean up immediately
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      isCancelled = true;
      if (unlisten) {
        unlisten();
      }
    };
  }, [refreshNotes, isRecentlySaved]);

  // Listen for "select-note" events from the backend (CLI, drag-drop, Open With, import from preview)
  useEffect(() => {
    const unlisten = listen<string>("select-note", (event) => {
      // Refresh the notes list so the sidebar shows the new note immediately
      refreshNotes();
      selectNote(event.payload);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [selectNote, refreshNotes]);

  // Listen for automatic wikilink refactoring updates on note rename/move
  useEffect(() => {
    const unlisten = listen<{
      count: number;
      files: number;
      updatedIds: string[];
    }>("wikilinks-updated", (event) => {
      const { count, files, updatedIds } = event.payload;
      for (const id of updatedIds || []) {
        markRecentlySaved(id);
      }
      refreshNotes();
      toast.success(
        `Updated ${count} ${count === 1 ? "wikilink" : "wikilinks"} across ${files} ${files === 1 ? "note" : "notes"}`,
      );
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [refreshNotes, markRecentlySaved]);

  // Listen for external-edit conflict backups so neither local nor remote edits are ever lost
  useEffect(() => {
    const unlisten = listen<{
      conflictId: string;
      originalTitle: string;
    }>("note-conflict-saved", (event) => {
      const { conflictId, originalTitle } = event.payload;
      markRecentlySaved(conflictId);
      setHasExternalChanges(false);
      refreshNotes();
      toast.warning(
        `External change detected on "${cleanTitle(originalTitle)}" — saved a backup copy`,
        {
          duration: 10000,
          action: {
            label: "Open Backup",
            onClick: () => {
              void selectNote(conflictId);
            },
          },
        },
      );
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [refreshNotes, selectNote, markRecentlySaved]);

  // Refresh notes when folder changes
  useEffect(() => {
    if (notesFolder) {
      refreshNotes();
    }
  }, [notesFolder, refreshNotes]);

  // Memoize data context value to prevent unnecessary re-renders
  const dataValue = useMemo<NotesDataContextValue>(
    () => ({
      notes,
      selectedNoteId,
      currentNote,
      notesFolder,
      isLoading,
      error,
      searchQuery,
      searchResults,
      isSearching,
      hasExternalChanges,
      reloadVersion,
      settingsRevision,
      canGoBack,
      canGoForward,
    }),
    [
      notes,
      selectedNoteId,
      currentNote,
      notesFolder,
      isLoading,
      error,
      searchQuery,
      searchResults,
      isSearching,
      hasExternalChanges,
      reloadVersion,
      settingsRevision,
      canGoBack,
      canGoForward,
    ]
  );

  // Memoize actions context value - these are stable callbacks
  const actionsValue = useMemo<NotesActionsContextValue>(
    () => ({
      selectNote,
      goBack,
      goForward,
      createNote,
      createNoteWithContent,
      openDailyNote,
      consumePendingNewNote,
      saveNote,
      deleteNote,
      restoreTrashedNote,
      duplicateNote,
      renameNote,
      refreshNotes,
      reloadCurrentNote,
      setNotesFolder,
      syncNotesFolder,
      search,
      clearSearch,
      pinNote,
      unpinNote,
      pinFolder,
      unpinFolder,
      reorderNotes,
      reorderPinnedNotes,
      reorderFolders,
      createNoteInFolder,
      createFolder: createFolderAction,
      deleteFolder: deleteFolderAction,
      renameFolder: renameFolderAction,
      moveNote: moveNoteAction,
      moveFolder: moveFolderAction,
    }),
    [
      selectNote,
      goBack,
      goForward,
      createNote,
      createNoteWithContent,
      openDailyNote,
      consumePendingNewNote,
      saveNote,
      deleteNote,
      restoreTrashedNote,
      duplicateNote,
      renameNote,
      refreshNotes,
      reloadCurrentNote,
      setNotesFolder,
      syncNotesFolder,
      search,
      clearSearch,
      pinNote,
      unpinNote,
      pinFolder,
      unpinFolder,
      reorderNotes,
      reorderPinnedNotes,
      reorderFolders,
      createNoteInFolder,
      createFolderAction,
      deleteFolderAction,
      renameFolderAction,
      moveNoteAction,
      moveFolderAction,
    ]
  );

  return (
    <NotesActionsContext.Provider value={actionsValue}>
      <NotesDataContext.Provider value={dataValue}>
        {children}
      </NotesDataContext.Provider>
    </NotesActionsContext.Provider>
  );
}

// Hook to get notes data (subscribes to data changes)
export function useNotesData() {
  const context = useContext(NotesDataContext);
  if (!context) {
    throw new Error("useNotesData must be used within a NotesProvider");
  }
  return context;
}

// Hook to get notes actions (stable references, rarely causes re-renders)
export function useNotesActions() {
  const context = useContext(NotesActionsContext);
  if (!context) {
    throw new Error("useNotesActions must be used within a NotesProvider");
  }
  return context;
}

// Combined hook for convenience (backward compatible)
export function useNotes() {
  const data = useNotesData();
  const actions = useNotesActions();
  return { ...data, ...actions };
}

// Optional hook that returns null when outside a NotesProvider (for preview mode)
export function useOptionalNotes() {
  const data = useContext(NotesDataContext);
  const actions = useContext(NotesActionsContext);
  if (!data || !actions) return null;
  return { ...data, ...actions };
}
