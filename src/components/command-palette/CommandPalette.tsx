import {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { useNotes } from "../../context/NotesContext";
import { useTheme, useShortcuts } from "../../context/ThemeContext";
import * as notesService from "../../services/notes";
import {
  downloadPdf,
  downloadMarkdown,
  downloadHtml,
  copyAsRichText,
} from "../../services/pdf";
import type { Settings } from "../../types/note";
import type { Editor } from "@tiptap/react";
import { CommandItem } from "../ui";
import { cleanTitle } from "../../lib/utils";
import { plainTextFromMarkdown } from "../../lib/plainText";
import {
  CopyIcon,
  DownloadIcon,
  SettingsIcon,
  SwatchIcon,
  AddNoteIcon,
  TrashIcon,
  PinIcon,
  ZenIcon,
  MarkdownIcon,
  FolderIcon,
  FolderPlusIcon,
  KeyboardIcon,
  NoteIcon,
  CalendarIcon,
  ExternalLinkIcon,
} from "../icons";
import {
  loadAllTemplates,
  renderTemplateContent,
  saveTemplate,
  type NoteTemplate,
} from "../../lib/templates";

interface Command {
  id: string;
  label: string;
  shortcut?: string;
  icon?: ReactNode;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
  onOpenShortcuts?: () => void;
  onOpenTemplates?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  editorRef?: React.RefObject<Editor | null>;
}

export function CommandPalette({
  open,
  onClose,
  onOpenSettings,
  onOpenShortcuts,
  onOpenTemplates,
  focusMode,
  onToggleFocusMode,
  editorRef,
}: CommandPaletteProps) {
  const {
    notes,
    selectNote,
    createNote,
    openDailyNote,
    createNoteWithContent,
    deleteNote,
    duplicateNote,
    currentNote,
    pinNote,
    unpinNote,
    notesFolder,
  } = useNotes();
  const { setTheme } = useTheme();
  const { getShortcutLabel } = useShortcuts();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [localSearchResults, setLocalSearchResults] = useState<
    { id: string; title: string; preview: string; modified: number }[] | null
  >(null);
  const [isSearchingBackend, setIsSearchingBackend] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRequestIdRef = useRef(0);

  // Load settings and templates when palette opens or current note changes
  useEffect(() => {
    if (open) {
      notesService.getSettings().then(setSettings);
      loadAllTemplates().then(setTemplates);
    }
  }, [open, currentNote?.id]);

  // Memoize commands array
  const commands = useMemo<Command[]>(() => {
    const foldersEnabled = settings?.foldersEnabled !== false;
    const baseCommands: Command[] = [
      {
        id: "new-note",
        label: "New Note",
        shortcut: getShortcutLabel("newNote"),
        icon: <AddNoteIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          createNote();
          onClose();
        },
      },
      {
        id: "daily-note",
        label: "Open Today's Daily Note",
        shortcut: getShortcutLabel("todayNote"),
        icon: <CalendarIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          void openDailyNote();
          onClose();
        },
      },
      ...(foldersEnabled
        ? [
            {
              id: "new-folder",
              label: "New Folder",
              shortcut: undefined,
              icon: <FolderPlusIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
              action: () => {
                onClose();
                window.dispatchEvent(new CustomEvent("create-new-folder"));
              },
            },
          ]
        : []),
      ...templates.map((tpl) => ({
        id: `template:${tpl.id}`,
        label: `New from Template: ${tpl.name}`,
        icon: <NoteIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          createNoteWithContent(renderTemplateContent(tpl.content));
          onClose();
        },
      })),
    ];

    // Add note-specific commands if a note is selected
    if (currentNote) {
      const isPinned =
        settings?.pinnedNoteIds?.includes(currentNote.id) || false;

      baseCommands.push(
        {
          id: isPinned ? "unpin-note" : "pin-note",
          label: isPinned ? "Unpin Current Note" : "Pin Current Note",
          icon: <PinIcon className="w-5 h-5 stroke-[1.3]" />,
          action: async () => {
            try {
              if (isPinned) {
                await unpinNote(currentNote.id);
              } else {
                await pinNote(currentNote.id);
              }
              onClose();
            } catch (error) {
              console.error("Failed to pin/unpin note:", error);
              toast.error(`Failed to ${isPinned ? "unpin" : "pin"} note`);
            }
          },
        },
        ...(foldersEnabled
          ? [
              {
                id: "move-note-folder",
                label: "Move Current Note to Folder…",
                icon: <FolderIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
                action: () => {
                  onClose();
                  window.dispatchEvent(new CustomEvent("open-move-note-menu"));
                },
              },
            ]
          : []),
        {
          id: "open-new-window",
          label: "Open Current Note in New Window",
          icon: <ExternalLinkIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: () => {
            const targetId = currentNote.id;
            onClose();
            void notesService.openNoteInNewWindow(targetId).catch((error) => {
              console.error("Failed to open in new window:", error);
              toast.error(
                typeof error === "string"
                  ? error
                  : "Failed to open in new window",
              );
            });
          },
        },
        {
          id: "save-as-template",
          label: "Save Current Note as Template",
          icon: <NoteIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              const name = cleanTitle(currentNote.title) || "Untitled Template";
              const saved = await saveTemplate(name, currentNote.content);
              toast.success(`Saved as template "${saved.name}"`);
              onClose();
            } catch (error) {
              console.error("Failed to save template:", error);
              toast.error(
                typeof error === "string"
                  ? error
                  : "Failed to save as template",
              );
            }
          },
        },
        {
          id: "duplicate-note",
          label: "Duplicate Current Note",
          shortcut: getShortcutLabel("duplicateNote"),
          icon: <CopyIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              await duplicateNote(currentNote.id);
              onClose();
            } catch (error) {
              console.error("Failed to duplicate note:", error);
              toast.error(
                error instanceof Error
                  ? error.message
                  : "Failed to duplicate note",
              );
            }
          },
        },
        {
          id: "delete-note",
          label: "Delete Current Note",
          icon: <TrashIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: () => {
            const targetId = currentNote.id;
            onClose();
            void deleteNote(targetId).catch((error) => {
              console.error("Failed to delete note:", error);
              toast.error(
                error instanceof Error
                  ? error.message
                  : "Failed to delete note",
              );
            });
          },
        },
        {
          id: "copy-rich-text",
          label: "Copy as Rich Text (Slack / Docs)",
          icon: <CopyIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              if (!editorRef?.current) {
                toast.error("Editor not available");
                return;
              }
              await copyAsRichText(editorRef.current, currentNote.content);
              toast.success("Copied as rich text");
              onClose();
            } catch (error) {
              console.error("Failed to copy rich text:", error);
              toast.error("Failed to copy");
            }
          },
        },
        {
          id: "copy-markdown",
          label: "Copy Markdown",
          icon: <CopyIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              await invoke("copy_to_clipboard", { text: currentNote.content });
              toast.success("Copied as Markdown");
              onClose();
            } catch (error) {
              console.error("Failed to copy markdown:", error);
              toast.error("Failed to copy");
            }
          },
        },
        {
          id: "copy-plain",
          label: "Copy Plain Text",
          icon: <CopyIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              const plainText = plainTextFromMarkdown(currentNote.content);
              await invoke("copy_to_clipboard", { text: plainText });
              toast.success("Copied as plain text");
              onClose();
            } catch (error) {
              console.error("Failed to copy plain text:", error);
              toast.error("Failed to copy");
            }
          },
        },
        {
          id: "copy-html",
          label: "Copy HTML",
          icon: <CopyIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              if (!editorRef?.current) {
                toast.error("Editor not available");
                return;
              }
              const html = editorRef.current.getHTML();
              await invoke("copy_to_clipboard", { text: html });
              toast.success("Copied as HTML");
              onClose();
            } catch (error) {
              console.error("Failed to copy HTML:", error);
              toast.error("Failed to copy");
            }
          },
        },
        {
          id: "download-pdf",
          label: "Print as PDF",
          shortcut: getShortcutLabel("printNote"),
          icon: <DownloadIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              if (!editorRef?.current || !currentNote) {
                toast.error("Editor not available");
                return;
              }
              const ed = editorRef.current;
              const title = currentNote.title;
              onClose();
              requestAnimationFrame(() => {
                void downloadPdf(ed, title).catch((error) => {
                  console.error("Failed to open print dialog:", error);
                  toast.error("Failed to open print dialog");
                });
              });
            } catch (error) {
              console.error("Failed to open print dialog:", error);
              toast.error("Failed to open print dialog");
            }
          },
        },
        {
          id: "download-html",
          label: "Export HTML",
          icon: <DownloadIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              if (!editorRef?.current || !currentNote) {
                toast.error("Editor not available");
                return;
              }
              const saved = await downloadHtml(
                editorRef.current,
                currentNote.title,
              );
              if (saved) {
                toast.success("HTML saved successfully");
                onClose();
              }
            } catch (error) {
              console.error("Failed to export HTML:", error);
              toast.error("Failed to save HTML");
            }
          },
        },
        {
          id: "download-markdown",
          label: "Export Markdown",
          icon: <DownloadIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
          action: async () => {
            try {
              if (!currentNote) {
                toast.error("No note selected");
                return;
              }
              // Use live editor content with nbsp cleanup, fall back to saved content
              let markdown = currentNote.content;
              const editorInstance = editorRef?.current;
              if (editorInstance) {
                const manager = editorInstance.storage.markdown?.manager;
                if (manager) {
                  markdown = manager.serialize(editorInstance.getJSON());
                  markdown = markdown.replace(/&nbsp;|&#160;/g, " ");
                } else {
                  markdown = editorInstance.getText();
                }
              }
              const saved = await downloadMarkdown(markdown, currentNote.title);
              if (saved) {
                toast.success("Markdown saved successfully");
                onClose();
              }
            } catch (error) {
              console.error("Failed to download markdown:", error);
              toast.error("Failed to save markdown");
            }
          },
        },
      );
    }

    // Focus mode (only when a note is open or already in focus mode) and source toggle
    if (currentNote || focusMode) {
      baseCommands.push({
        id: "focus-mode",
        label: focusMode ? "Exit Focus Mode" : "Enter Focus Mode",
        shortcut: getShortcutLabel("focusMode"),
        icon: <ZenIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          onToggleFocusMode?.();
          onClose();
        },
      });
    }
    baseCommands.push({
      id: "toggle-source",
      label: "Toggle Markdown Source",
      shortcut: getShortcutLabel("toggleSourceMode"),
      icon: <MarkdownIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
      action: () => {
        window.dispatchEvent(new CustomEvent("toggle-source-mode"));
        onClose();
      },
    });

    // Open notes folder
    if (notesFolder) {
      baseCommands.push({
        id: "open-folder",
        label: "Open Notes Folder",
        icon: <FolderIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: async () => {
          try {
            await invoke("open_in_file_manager", { path: notesFolder });
            onClose();
          } catch (error) {
            console.error("Failed to open folder:", error);
            toast.error("Failed to open folder");
          }
        },
      });
    }

    // Keyboard shortcuts, templates, settings, and theme commands at the bottom
    baseCommands.push(
      ...(onOpenTemplates
        ? [
            {
              id: "manage-templates",
              label: "Manage Templates",
              icon: <NoteIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
              action: () => {
                onOpenTemplates();
                onClose();
              },
            },
          ]
        : []),
      {
        id: "keyboard-shortcuts",
        label: "Keyboard Shortcuts",
        shortcut: getShortcutLabel("openShortcuts"),
        icon: <KeyboardIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          onOpenShortcuts?.();
          onClose();
        },
      },
      {
        id: "settings",
        label: "Settings",
        shortcut: getShortcutLabel("openSettings"),
        icon: <SettingsIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          onOpenSettings?.();
          onClose();
        },
      },
      {
        id: "theme-light",
        label: `Switch Theme to Light Mode`,
        icon: <SwatchIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          setTheme("light");
          onClose();
        },
      },
      {
        id: "theme-dark",
        label: `Switch Theme to Dark Mode`,
        icon: <SwatchIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          setTheme("dark");
          onClose();
        },
      },
      {
        id: "theme-system",
        label: `Switch Theme to System Mode`,
        icon: <SwatchIcon className="w-4.5 h-4.5 stroke-[1.5]" />,
        action: () => {
          setTheme("system");
          onClose();
        },
      },
    );

    return baseCommands;
  }, [
    createNote,
    openDailyNote,
    createNoteWithContent,
    templates,
    currentNote,
    deleteNote,
    duplicateNote,
    onClose,
    onOpenSettings,
    setTheme,
    settings,
    pinNote,
    unpinNote,
    focusMode,
    onToggleFocusMode,
    notesFolder,
    onOpenShortcuts,
    onOpenTemplates,
    getShortcutLabel,
  ]);

  const trimmedQuery = query.trim();
  const isCommandOnlyMode = trimmedQuery.startsWith(">");
  const commandQuery = isCommandOnlyMode
    ? trimmedQuery.slice(1).trim().toLowerCase()
    : trimmedQuery.toLowerCase();

  // Debounced search using Tantivy (local state, doesn't affect sidebar)
  // Guarded with monotonic request ID so stale responses never overwrite newer queries
  useEffect(() => {
    if (!open) return;

    const requestId = ++searchRequestIdRef.current;

    if (!trimmedQuery || isCommandOnlyMode) {
      setLocalSearchResults(null);
      setIsSearchingBackend(false);
      return;
    }

    setLocalSearchResults(null);
    setIsSearchingBackend(true);

    // Debounce search calls
    const timer = setTimeout(async () => {
      try {
        const results = await invoke<
          {
            id: string;
            title: string;
            preview: string;
            modified: number;
            score: number;
          }[]
        >("search_notes", { query: trimmedQuery });
        if (searchRequestIdRef.current === requestId) {
          setLocalSearchResults(results);
          setIsSearchingBackend(false);
        }
      } catch (err) {
        if (searchRequestIdRef.current === requestId) {
          console.error("Search failed:", err);
          setIsSearchingBackend(false);
        }
      }
    }, 150);

    return () => clearTimeout(timer);
  }, [trimmedQuery, isCommandOnlyMode, open]);

  // Clear local search when palette closes
  useEffect(() => {
    if (!open) {
      searchRequestIdRef.current += 1;
      setLocalSearchResults(null);
      setIsSearchingBackend(false);
    }
  }, [open]);

  // Merge instant local title/preview/path matches with full-text Tantivy results
  // so folder-path and partial-title matches never disappear after the 150ms search settles
  const filteredNotes = useMemo(() => {
    if (isCommandOnlyMode) return [];
    if (!trimmedQuery) return notes;
    const q = trimmedQuery.toLowerCase();
    const localMatches = notes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.preview.toLowerCase().includes(q) ||
        n.id.toLowerCase().includes(q),
    );
    if (localSearchResults === null) return localMatches;
    const seen = new Set(localSearchResults.map((r) => r.id));
    return [
      ...localSearchResults,
      ...localMatches.filter((n) => !seen.has(n.id)),
    ];
  }, [trimmedQuery, isCommandOnlyMode, notes, localSearchResults]);

  // Memoize filtered commands
  const filteredCommands = useMemo(() => {
    if (!commandQuery) return commands;
    return commands.filter((cmd) =>
      cmd.label.toLowerCase().includes(commandQuery),
    );
  }, [commandQuery, commands]);

  const displayedNotes = useMemo(
    () => filteredNotes.slice(0, 10),
    [filteredNotes],
  );

  // Memoize all items (notes first for quick-open ergonomics, then commands;
  // or commands-only when prefixed with ">")
  const allItems = useMemo(
    () => [
      ...displayedNotes.map((note) => ({
        type: "note" as const,
        id: note.id,
        label: cleanTitle(note.title),
        preview: note.preview,
        action: () => {
          selectNote(note.id);
          onClose();
        },
      })),
      ...filteredCommands.map((cmd) => ({
        type: "command" as const,
        id: cmd.id,
        label: cmd.label,
        shortcut: cmd.shortcut,
        icon: cmd.icon,
        action: cmd.action,
      })),
    ],
    [displayedNotes, filteredCommands, selectNote, onClose],
  );

  const selectionViaKeyboardRef = useRef(false);

  // Reset state when opened
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 50);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Close on Escape even during the initial focus delay or if focus leaves the palette
  useEffect(() => {
    if (!open) return;
    const onWindowKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown, true);
    return () => window.removeEventListener("keydown", onWindowKeyDown, true);
  }, [open, onClose]);

  // Reset selection when items change
  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // Clamp selectedIndex if list shrinks
  useEffect(() => {
    if (allItems.length > 0 && selectedIndex >= allItems.length) {
      setSelectedIndex(allItems.length - 1);
    }
  }, [allItems.length, selectedIndex]);

  // Scroll selected item into view only when navigating via keyboard (not pointer hover)
  useEffect(() => {
    if (!selectionViaKeyboardRef.current || !listRef.current) return;
    selectionViaKeyboardRef.current = false;
    const selectedItem = listRef.current.querySelector(
      `[data-index="${selectedIndex}"]`,
    );
    selectedItem?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          e.stopPropagation();
          if (allItems.length > 0) {
            selectionViaKeyboardRef.current = true;
            setSelectedIndex((i) => Math.min(i + 1, allItems.length - 1));
          }
          break;
        case "ArrowUp":
          e.preventDefault();
          e.stopPropagation();
          if (allItems.length > 0) {
            selectionViaKeyboardRef.current = true;
            setSelectedIndex((i) => Math.max(i - 1, 0));
          }
          break;
        case "Enter":
          e.preventDefault();
          e.stopPropagation();
          if (allItems[selectedIndex]) {
            allItems[selectedIndex].action();
          }
          break;
        case "Escape":
          e.preventDefault();
          e.stopPropagation();
          onClose();
          break;
      }
    },
    [allItems, selectedIndex, onClose],
  );

  if (!open) return null;

  const notesCount = displayedNotes.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex items-center justify-center py-11 px-4 pointer-events-none"
    >
      {/* Palette */}
      <div className="relative w-full h-full max-h-108 max-w-2xl bg-bg rounded-xl shadow-2xl overflow-hidden border border-border animate-slide-down flex flex-col pointer-events-auto">
        {/* Search input */}
        <div className="border-b border-border flex-none">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes, or type > for commands…"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className="w-full px-4.5 py-3.5 text-[17px] bg-transparent outline-none text-text placeholder-text-muted/50"
          />
        </div>

        {/* Results */}
        <div ref={listRef} className="overflow-y-auto h-full p-2.5 flex-1">
          {allItems.length === 0 ? (
            <div className="text-sm font-medium opacity-50 text-text-muted p-2">
              {isSearchingBackend ? "Searching…" : "No results found"}
            </div>
          ) : (
            <>
              {/* Notes section (prioritized above commands) */}
              {displayedNotes.length > 0 && (
                <div className={filteredCommands.length > 0 ? "space-y-0.5 mb-5" : "space-y-0.5"}>
                  <div className="text-sm font-medium text-text-muted px-2.5 py-1.5">
                    Notes
                  </div>
                  {displayedNotes.map((note, i) => {
                    const title = cleanTitle(note.title);
                    const firstLetter = title.charAt(0).toUpperCase();
                    // Clean subtitle: treat whitespace-only or &nbsp; as empty
                    const cleanSubtitle = note.preview
                      ?.replace(/&nbsp;/g, " ")
                      .replace(/\u00A0/g, " ")
                      .trim();
                    const lastSlash = note.id.lastIndexOf("/");
                    const folderPath =
                      lastSlash > 0
                        ? note.id
                            .substring(0, lastSlash)
                            .split("/")
                            .join(" / ")
                        : undefined;
                    return (
                      <div key={note.id} data-index={i}>
                        <CommandItem
                          label={title}
                          subtitle={cleanSubtitle}
                          badge={folderPath}
                          iconText={firstLetter}
                          variant="note"
                          isSelected={selectedIndex === i}
                          onMouseEnter={() => setSelectedIndex(i)}
                          onClick={allItems[i].action}
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Commands section */}
              {filteredCommands.length > 0 && (
                <div className="space-y-0.5">
                  <div className="text-sm font-medium text-text-muted px-2.5 py-1.5">
                    Commands
                  </div>
                  {filteredCommands.map((cmd, i) => {
                    const index = notesCount + i;
                    return (
                      <div key={cmd.id} data-index={index}>
                        <CommandItem
                          label={cmd.label}
                          shortcut={cmd.shortcut}
                          icon={cmd.icon}
                          isSelected={selectedIndex === index}
                          onMouseEnter={() => setSelectedIndex(index)}
                          onClick={cmd.action}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
