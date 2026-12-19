import {
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useState,
} from "react";
import {
  useEditor,
  EditorContent,
  ReactRenderer,
  ReactNodeViewRenderer,
  type Editor as TiptapEditor,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import TaskList from "@tiptap/extension-task-list";
import { SortableTaskItem } from "./SortableTaskItem";
import { Table, TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { lowlight } from "./lowlight";
import { CodeBlockView } from "./CodeBlockView";
import { Extension, InputRule, type JSONContent } from "@tiptap/core";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import tippy, { type Instance as TippyInstance } from "tippy.js";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { isMac, isWindows } from "../../lib/platform";
import { useShortcuts } from "../../context/ThemeContext";
import { matchesShortcut } from "../../lib/shortcuts";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Menu, MenuItem, PredefinedMenuItem } from "@tauri-apps/api/menu";
import { useOptionalNotes } from "../../context/NotesContext";
import { useTheme } from "../../context/ThemeContext";
import { Frontmatter } from "./Frontmatter";
import { LinkEditor } from "./LinkEditor";
import { EmojiPicker } from "./EmojiPicker";
import { SearchToolbar } from "./SearchToolbar";
import { SlashCommand } from "./SlashCommand";
import { Wikilink, type WikilinkStorage } from "./Wikilink";
import { WikilinkSuggestion } from "./WikilinkSuggestion";
import { TagHighlight } from "./TagHighlight";
import { EditorWidthHandles } from "./EditorWidthHandle";
import { HighlightMark } from "./HighlightMark";
import { Callout } from "./Callout";
import { Divider } from "./Divider";
import { ToggleBlock } from "./ToggleBlock";
import { ResizableImage } from "./ResizableImage";
import { BubbleMenuBar } from "./BubbleMenuBar";
import { TableControls } from "./TableControls";
import { TableOfContents } from "./TableOfContents";
import { BacklinksPanel } from "./BacklinksPanel";
import {
  cn,
  cleanTitle,
  slugifyHeading,
  normalizeUrl,
  isAllowedUrlScheme,
  getSafeExternalUrl,
  isSafeRelativeAssetPath,
} from "../../lib/utils";
import { resolveWikilink } from "../../lib/wikilinks";
import { plainTextFromMarkdown } from "../../lib/plainText";
import { Button, IconButton, Tooltip } from "../ui";
import { FolderNameDialog } from "../notes/FolderNameDialog";
import * as notesService from "../../services/notes";
import {
  downloadPdf,
  downloadMarkdown,
  downloadHtml,
  copyAsRichText,
} from "../../services/pdf";
import type { Settings } from "../../types/note";
import {
  ListIcon,
  SpinnerIcon,
  CircleCheckIcon,
  CopyIcon,
  DownloadIcon,
  ShareIcon,
  RefreshCwIcon,
  PinIcon,
  SearchIcon,
  MarkdownIcon,
  MarkdownOffIcon,
  FolderIcon,
  FolderPlusIcon,
  ChevronDownIcon,
  CheckIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ZenIcon,
  ColumnsIcon,
  XIcon,
} from "../icons";

function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function focusAndSelectTitle(editor: TiptapEditor): boolean {
  let titleFrom = -1;
  let titleTo = -1;

  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "heading" || node.attrs.level !== 1) {
      return true;
    }
    titleFrom = pos + 1;
    titleTo = pos + node.nodeSize - 1;
    return false;
  });

  if (titleFrom < 0 || titleTo < 0) return false;

  editor
    .chain()
    .focus()
    .command(({ tr }) => {
      tr.setMeta("suppressBubbleMenu", true);
      return true;
    })
    .setTextSelection(
      titleFrom === titleTo ? titleFrom : { from: titleFrom, to: titleTo },
    )
    .run();

  return true;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

// Search highlight extension - adds highlight backgrounds to search matches
const searchHighlightPluginKey = new PluginKey("searchHighlight");

interface SearchHighlightOptions {
  matches: Array<{ from: number; to: number }>;
  currentIndex: number;
}

const SearchHighlight = Extension.create<SearchHighlightOptions>({
  name: "searchHighlight",

  addOptions() {
    return {
      matches: [],
      currentIndex: 0,
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: searchHighlightPluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, oldSet) => {
            // Map decorations through document changes
            const set = oldSet.map(tr.mapping, tr.doc);

            // Check if we need to update decorations (from transaction meta)
            const meta = tr.getMeta(searchHighlightPluginKey);
            if (meta !== undefined) {
              return meta.decorationSet;
            }

            return set;
          },
        },
        props: {
          decorations: (state) => {
            return searchHighlightPluginKey.getState(state);
          },
        },
      }),
    ];
  },
});

// Data source for preview mode — bypasses NotesContext
export interface PreviewModeData {
  /** Relative note ID when rendered inside a vault split pane (falls back to `filePath`). */
  id?: string;
  content: string | null;
  title: string;
  filePath: string;
  modified: number;
  hasExternalChanges: boolean;
  reloadVersion: number;
  save: (content: string) => Promise<void>;
  reload: () => Promise<void>;
}

export interface TemplateModeData {
  id: string;
  name: string;
  content: string;
  save: (content: string) => Promise<void>;
  rename: (newName: string) => Promise<void>;
  onDone: () => void;
}

interface EditorProps {
  onToggleSidebar?: () => void;
  sidebarVisible?: boolean;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  splitOpen?: boolean;
  onToggleSplit?: () => void;
  isSplitPane?: boolean;
  onCloseSplit?: () => void;
  previewMode?: PreviewModeData;
  templateMode?: TemplateModeData;
  onEditorReady?: (editor: TiptapEditor | null) => void;
  onSaveToFolder?: () => void;
  saveToFolderDisabled?: boolean;
}

/**
 * Get character offsets where each top-level block starts in markdown.
 * Blocks are separated by blank lines, with awareness of code fences
 * and ATX headings.
 */
function getMarkdownBlockOffsets(md: string): number[] {
  const offsets: number[] = [];
  const lines = md.split("\n");
  let pos = 0;
  let prevBlank = true; // treat doc start as preceded by blank
  let inCodeFence = false;

  for (const line of lines) {
    const trimmed = line.trimStart();

    if (inCodeFence) {
      // Only look for closing fence; don't start new blocks inside code
      if (trimmed.startsWith("```")) {
        inCodeFence = false;
      }
    } else if (trimmed.startsWith("```")) {
      // Opening fence is always a block start
      offsets.push(pos);
      inCodeFence = true;
      prevBlank = false;
    } else {
      const isBlank = trimmed === "";
      // Start a new block after a blank line, or for ATX headings
      if (!isBlank && (prevBlank || trimmed.startsWith("#"))) {
        offsets.push(pos);
      }
      prevBlank = isBlank;
    }

    pos += line.length + 1;
  }

  return offsets;
}

/** ProseMirror position at the start of the Nth top-level block. */
function blockIndexToPos(
  doc: { childCount: number; child: (i: number) => { nodeSize: number } },
  blockIndex: number,
): number {
  const idx = Math.max(0, Math.min(blockIndex, doc.childCount - 1));
  let pos = 1; // 1 for doc opening token
  for (let i = 0; i < idx; i++) {
    pos += doc.child(i).nodeSize;
  }
  return pos;
}

export function Editor({
  onToggleSidebar: _onToggleSidebar,
  sidebarVisible,
  focusMode,
  onToggleFocusMode,
  splitOpen,
  onToggleSplit,
  isSplitPane,
  onCloseSplit,
  onEditorReady,
  previewMode,
  templateMode,
  onSaveToFolder,
  saveToFolderDisabled,
}: EditorProps) {
  // Always call the hook (rules of hooks), but it returns null outside NotesProvider
  const notesCtx = useOptionalNotes();
  const isSpecialMode = Boolean(previewMode || templateMode);
  const [templateNameDraft, setTemplateNameDraft] = useState(
    templateMode?.name ?? "",
  );
  const skipTemplateBlurRef = useRef(false);

  const templateModifiedRef = useRef<number>(Math.floor(Date.now() / 1000));
  useEffect(() => {
    setTemplateNameDraft(templateMode?.name ?? "");
    templateModifiedRef.current = Math.floor(Date.now() / 1000);
  }, [templateMode?.id, templateMode?.name, templateMode?.content]);

  const currentNote = templateMode
    ? {
        id: `__template__:${templateMode.id}`,
        title: templateMode.name,
        content: templateMode.content,
        path: `templates/${templateMode.id}.md`,
        modified: templateModifiedRef.current,
      }
    : previewMode
      ? previewMode.content !== null
        ? {
            id: previewMode.id ?? previewMode.filePath,
            title: previewMode.title,
            content: previewMode.content,
            path: previewMode.filePath,
            modified: previewMode.modified,
          }
        : null
      : (notesCtx?.currentNote ?? null);

  const saveNote = templateMode
    ? async (content: string, _noteId?: string) => {
        await templateMode.save(content);
      }
    : previewMode
      ? async (content: string, _noteId?: string) => {
          await previewMode.save(content);
        }
      : notesCtx!.saveNote;

  const createNote = notesCtx?.createNote;
  const openDailyNote = notesCtx?.openDailyNote;
  const { getShortcut, getShortcutLabel } = useShortcuts();
  const consumePendingNewNote = notesCtx?.consumePendingNewNote;
  const hasExternalChanges = templateMode
    ? false
    : previewMode
      ? previewMode.hasExternalChanges
      : notesCtx!.hasExternalChanges;
  const reloadCurrentNote = templateMode
    ? async () => {}
    : previewMode
      ? previewMode.reload
      : notesCtx!.reloadCurrentNote;
  const reloadVersion = templateMode
    ? 0
    : previewMode
      ? previewMode.reloadVersion
      : notesCtx!.reloadVersion;
  const pinNote = notesCtx?.pinNote;
  const unpinNote = notesCtx?.unpinNote;
  const notes = notesCtx?.notes;
  const { textDirection, spellCheck } = useTheme();
  const [isSaving, setIsSaving] = useState(false);
  const [wordCount, setWordCount] = useState(0);
  const [tocOpen, setTocOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("alderpad:tocOpen");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  // Force re-render when selection changes to update toolbar active states
  const [, setSelectionKey] = useState(0);
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const [availableFolders, setAvailableFolders] = useState<string[]>([]);
  const [newFolderMoveDialogOpen, setNewFolderMoveDialogOpen] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);

  const toggleToc = useCallback(() => {
    setTocOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("alderpad:tocOpen", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Delay format bar / header transitions only when the sidebar needs to animate closed
  const needsSidebarDelay = focusMode && sidebarVisible;
  // Source mode state
  const [sourceMode, setSourceMode] = useState(false);
  const sourceModeRef = useRef(false);
  sourceModeRef.current = sourceMode;
  const [sourceContent, setSourceContent] = useState("");
  const sourceTimeoutRef = useRef<number | null>(null);
  const sourceContentRef = useRef("");
  sourceContentRef.current = sourceContent;
  const sourceNeedsSaveRef = useRef(false);
  const saveNoteRef = useRef(saveNote);
  saveNoteRef.current = saveNote;
  const sourceModeTransitionRef = useRef<{
    topBlockIndex: number;
    cursorBlockIndex: number;
    md?: string;
  } | null>(null);
  // Search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [isReplaceOpen, setIsReplaceOpen] = useState(false);
  const [searchMatches, setSearchMatches] = useState<
    Array<{ from: number; to: number }>
  >([]);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [searchDocRevision, setSearchDocRevision] = useState(0);
  const searchOpenRef = useRef(false);
  searchOpenRef.current = searchOpen;
  const lastScrolledQueryRef = useRef("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sourceTextareaRef = useRef<HTMLTextAreaElement>(null);
  const saveTimeoutRef = useRef<number | null>(null);
  const linkPopupRef = useRef<TippyInstance | null>(null);
  const emojiPopupRef = useRef<TippyInstance | null>(null);
  const isLoadingRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<TiptapEditor | null>(null);
  const currentNoteIdRef = useRef<string | null>(null);
  // Track if we need to save (use ref to avoid computing markdown on every keystroke)
  const needsSaveRef = useRef(false);
  // Stable refs for wikilink click handler (avoids re-registering listener on every notes change)
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const notesCtxRef = useRef(notesCtx);
  notesCtxRef.current = notesCtx;

  // Keep ref in sync with current note ID
  currentNoteIdRef.current = currentNote?.id ?? null;

  // Get markdown from editor
  const getMarkdown = useCallback(
    (editorInstance: ReturnType<typeof useEditor>) => {
      if (!editorInstance) return "";
      const manager = editorInstance.storage.markdown?.manager;
      if (manager) {
        let markdown = manager.serialize(editorInstance.getJSON());
        // Clean up nbsp entities that TipTap inserts (especially in table cells)
        markdown = markdown.replace(/&nbsp;|&#160;/g, " ");
        return markdown;
      }
      // Fallback to plain text
      return editorInstance.getText();
    },
    [],
  );

  // Load settings when active note, folder, or settingsRevision changes (avoids re-reading on every autosave)
  useEffect(() => {
    if (currentNote?.id && !previewMode) {
      notesService
        .getSettings()
        .then(setSettings)
        .catch((error) => {
          console.error("Failed to load settings:", error);
        });
    }
  }, [currentNote?.id, notesCtx?.settingsRevision, notesCtx?.notesFolder, previewMode]);

  // Calculate if current note is pinned
  const isPinned =
    settings?.pinnedNoteIds?.includes(currentNote?.id || "") || false;

  // Find all non-overlapping matches in raw markdown source text (case-insensitive)
  const findSourceMatches = useCallback((query: string, text: string) => {
    if (!query.trim()) return [];
    const lowerQuery = query.toLowerCase();
    const lowerText = text.toLowerCase();
    const matches: Array<{ from: number; to: number }> = [];
    const step = Math.max(1, query.length);
    let pos = 0;
    while (pos < lowerText.length && matches.length < 500) {
      const idx = lowerText.indexOf(lowerQuery, pos);
      if (idx === -1) break;
      matches.push({ from: idx, to: idx + query.length });
      pos = idx + step;
    }
    return matches;
  }, []);

  // Scroll & select a match inside the Source Mode textarea
  const highlightSourceMatch = useCallback(
    (
      matches: Array<{ from: number; to: number }>,
      index: number,
      shouldScroll = true,
    ) => {
      if (!shouldScroll) return;
      const textarea = sourceTextareaRef.current;
      const match = matches[index];
      if (!textarea || !match) return;
      textarea.setSelectionRange(match.from, match.to);
      const linesBefore =
        sourceContentRef.current.slice(0, match.from).split("\n").length - 1;
      const lineHeight = parseFloat(getComputedStyle(textarea).lineHeight) || 20;
      const targetTop = Math.max(
        0,
        linesBefore * lineHeight - textarea.clientHeight / 3,
      );
      textarea.scrollTop = targetTop;
    },
    [],
  );

  // Find all non-overlapping matches for search query (case-insensitive, works across inline marks like **foo**bar)
  const findMatches = useCallback(
    (query: string, editorInstance: TiptapEditor | null) => {
      if (!editorInstance || !query.trim()) return [];

      const doc = editorInstance.state.doc;
      const lowerQuery = query.toLowerCase();
      const matches: Array<{ from: number; to: number }> = [];
      const step = Math.max(1, query.length);

      // Walk textblocks so matches spanning inline marks (bold/italic/highlight/link) are found
      doc.descendants((node, nodePos) => {
        if (matches.length >= 500) return false;
        if (!node.isTextblock) return true;

        let blockText = "";
        const posMap: number[] = [];

        node.forEach((child, offset) => {
          if (child.isText && child.text) {
            const startPos = nodePos + 1 + offset;
            for (let i = 0; i < child.text.length; i++) {
              blockText += child.text[i];
              posMap.push(startPos + i);
            }
          } else if (child.isInline) {
            // Insert a sentinel boundary for inline atomic nodes (e.g. wikilink / hardBreak)
            blockText += "\uFFFC";
            posMap.push(nodePos + 1 + offset);
          }
        });

        if (!blockText) return false;
        const lowerText = blockText.toLowerCase();
        let searchPos = 0;
        while (searchPos < lowerText.length && matches.length < 500) {
          const index = lowerText.indexOf(lowerQuery, searchPos);
          if (index === -1) break;

          const matchFrom = posMap[index];
          const matchTo = posMap[index + query.length - 1] + 1;
          if (matchFrom !== undefined && matchTo <= doc.content.size) {
            matches.push({ from: matchFrom, to: matchTo });
          }

          searchPos = index + step;
        }
        return false;
      });

      return matches;
    },
    [],
  );

  // Update search decorations - applies yellow backgrounds to all matches
  const updateSearchDecorations = useCallback(
    (
      matches: Array<{ from: number; to: number }>,
      currentIndex: number,
      editorInstance: TiptapEditor | null,
      shouldScroll = true,
    ) => {
      if (!editorInstance) return;

      try {
        const { state } = editorInstance;
        const decorations: Decoration[] = [];

        // Add decorations for all matches
        matches.forEach((match, index) => {
          const isActive = index === currentIndex;
          decorations.push(
            Decoration.inline(match.from, match.to, {
              class: isActive ? "search-match-active" : "search-match",
            }),
          );
        });

        const decorationSet = DecorationSet.create(state.doc, decorations);

        // Update decorations via transaction
        const tr = state.tr.setMeta(searchHighlightPluginKey, {
          decorationSet,
        });

        editorInstance.view.dispatch(tr);

        // Scroll to current match only when navigating or changing search query (not on live typing)
        if (shouldScroll && matches[currentIndex]) {
          const match = matches[currentIndex];
          const { node } = editorInstance.view.domAtPos(match.from);
          const element =
            node.nodeType === Node.ELEMENT_NODE
              ? (node as HTMLElement)
              : node.parentElement;

          if (element) {
            element.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }
      } catch (error) {
        console.error("Failed to update search decorations:", error);
      }
    },
    [],
  );

  // Track in-flight save promise so flushPendingSave waits for already-started saves too
  const inFlightSaveRef = useRef<Promise<void> | null>(null);

  // Immediate save function (used for flushing)
  const saveImmediately = useCallback(
    async (noteId: string, content: string) => {
      setIsSaving(true);
      const task = (async () => {
        try {
          lastSaveRef.current = { noteId, content };
          await saveNote(content, noteId);
        } finally {
          setIsSaving(false);
        }
      })();
      inFlightSaveRef.current = task;
      try {
        await task;
      } finally {
        if (inFlightSaveRef.current === task) {
          inFlightSaveRef.current = null;
        }
      }
    },
    [saveNote],
  );

  // Flush any pending save immediately (saves to the note currently loaded in editor)
  const flushPendingSave = useCallback(async () => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    if (sourceTimeoutRef.current) {
      clearTimeout(sourceTimeoutRef.current);
      sourceTimeoutRef.current = null;
    }

    // Flush pending source mode edits first if present
    if (sourceNeedsSaveRef.current && loadedNoteIdRef.current) {
      sourceNeedsSaveRef.current = false;
      await saveImmediately(loadedNoteIdRef.current, sourceContentRef.current);
      return;
    }

    // Use loadedNoteIdRef (the note in the editor) not currentNoteIdRef (which may have changed)
    if (needsSaveRef.current && editorRef.current && loadedNoteIdRef.current) {
      needsSaveRef.current = false;
      const markdown = getMarkdown(editorRef.current);
      await saveImmediately(loadedNoteIdRef.current, markdown);
      return;
    }

    // If an earlier autosave is still writing to disk, wait for it to finish
    if (inFlightSaveRef.current) {
      await inFlightSaveRef.current;
    }
  }, [saveImmediately, getMarkdown]);

  // Load folder list whenever the header breadcrumb move menu opens
  useEffect(() => {
    if (!moveMenuOpen || previewMode || !notesCtx) return;
    notesService
      .listFolders()
      .then((folders) =>
        setAvailableFolders(
          [...folders].sort((a, b) =>
            a.localeCompare(b, undefined, { sensitivity: "base" }),
          ),
        ),
      )
      .catch(() => setAvailableFolders([]));
  }, [moveMenuOpen, previewMode, notesCtx]);

  // Open breadcrumb move menu when triggered from Command Palette
  useEffect(() => {
    const handleOpenMoveMenu = () => {
      if (isSplitPane) return;
      if (
        !previewMode &&
        !templateMode &&
        notesCtxRef.current &&
        currentNoteIdRef.current &&
        settings?.foldersEnabled !== false
      ) {
        setMoveMenuOpen(true);
      }
    };
    window.addEventListener("open-move-note-menu", handleOpenMoveMenu);
    return () =>
      window.removeEventListener("open-move-note-menu", handleOpenMoveMenu);
  }, [previewMode, templateMode, settings?.foldersEnabled, isSplitPane]);

  const handleMoveCurrentNote = useCallback(
    async (targetFolder: string) => {
      const ctx = notesCtxRef.current;
      if (!ctx || previewMode) return;
      try {
        await flushPendingSave();
        const noteId = currentNoteIdRef.current;
        if (!noteId) return;
        const currentFolder = noteId.includes("/")
          ? noteId.slice(0, noteId.lastIndexOf("/"))
          : "";
        if (currentFolder === targetFolder) return;
        await ctx.moveNote(noteId, targetFolder);
        if (targetFolder) {
          window.dispatchEvent(
            new CustomEvent("expand-folder", { detail: targetFolder }),
          );
        }
        toast.success(
          targetFolder
            ? `Moved to "${targetFolder.replace(/\//g, " / ")}"`
            : "Removed from folder",
        );
      } catch (error) {
        console.error("Failed to move note:", error);
        toast.error(
          error instanceof Error ? error.message : "Failed to move note",
        );
      }
    },
    [flushPendingSave, previewMode],
  );

  const handleCreateFolderAndMove = useCallback(
    async (folderName: string) => {
      const ctx = notesCtxRef.current;
      if (!ctx || previewMode) return;
      try {
        await ctx.createFolder("", folderName);
        setNewFolderMoveDialogOpen(false);
        await handleMoveCurrentNote(folderName);
      } catch (error) {
        console.error("Failed to create folder and move note:", error);
        toast.error(
          error instanceof Error ? error.message : "Failed to create folder",
        );
      }
    },
    [handleMoveCurrentNote, previewMode],
  );

  // Schedule a debounced save (markdown computed only when timer fires)
  const scheduleSave = useCallback(() => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    const savingNoteId = currentNote?.id;
    if (!savingNoteId) return;

    needsSaveRef.current = true;

    saveTimeoutRef.current = window.setTimeout(async () => {
      if (currentNoteIdRef.current !== savingNoteId || !needsSaveRef.current) {
        return;
      }

      // Compute markdown only now, when we actually save
      if (editorRef.current) {
        needsSaveRef.current = false;
        const markdown = getMarkdown(editorRef.current);
        await saveImmediately(savingNoteId, markdown);
      }
    }, 500);
  }, [saveImmediately, getMarkdown, currentNote?.id]);

  const editor = useEditor({
    textDirection,
    extensions: [
      StarterKit.configure({
        heading: {
          levels: [1, 2, 3, 4, 5, 6],
        },
        codeBlock: false,
        horizontalRule: false,
        link: false,
      }),
      Divider,
      CodeBlockLowlight.extend({
        addNodeView() {
          return ReactNodeViewRenderer(CodeBlockView);
        },
      }).configure({
        lowlight,
        defaultLanguage: null,
      }),
      Placeholder.configure({
        showOnlyCurrent: true,
        placeholder: ({ node }) => {
          if (node.type.name === "heading" && node.attrs.level === 1) {
            return "Untitled";
          }
          return "Type / for blocks…";
        },
      }),
      Link.configure({
        openOnClick: false,
        HTMLAttributes: {
          class: "underline cursor-pointer",
        },
      }),
      // Convert markdown link syntax [text](url) into real links when typed
      Extension.create({
        name: "markdownLinkInputRule",
        addInputRules() {
          return [
            new InputRule({
              find: /\[([^\]]+)\]\(([^)]+)\)$/,
              handler: ({ state, range, match, commands }) => {
                const [, text, rawUrl] = match;
                const url = normalizeUrl(rawUrl);
                const isSafe =
                  url.startsWith("#") ||
                  (/^assets\//i.test(url) && isSafeRelativeAssetPath(url)) ||
                  isAllowedUrlScheme(url);
                if (!isSafe) return;
                commands.command(({ tr }) => {
                  const linkMark = state.schema.marks.link.create({
                    href: url,
                  });
                  const textNode = state.schema.text(text, [linkMark]);
                  tr.replaceWith(range.from, range.to, textNode);
                  return true;
                });
              },
            }),
          ];
        },
      }),
      ResizableImage.configure({
        inline: false,
        allowBase64: false,
      }),
      HighlightMark,
      Callout,
      ToggleBlock,
      TaskList,
      SortableTaskItem.configure({
        nested: true,
      }),
      Table.extend({
        renderMarkdown(node: JSONContent, helpers) {
          const rowNodes = node.content || [];
          if (rowNodes.length === 0) return "";
          const rows: string[][] = rowNodes.map((rowNode) => {
            const cellNodes = rowNode.content || [];
            return cellNodes.map((cellNode) => {
              const raw = helpers
                .renderChildren(cellNode.content || [], "<br>")
                .replace(/\u001f/g, "<br>")
                .replace(/\r?\n+/g, "<br>")
                .replace(/(?<!\\)\|/g, "\\|")
                .trim();
              return raw;
            });
          });

          const columnCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
          if (columnCount === 0) return "";

          const colWidths = new Array<number>(columnCount).fill(3);
          for (const r of rows) {
            for (let i = 0; i < columnCount; i++) {
              const len = (r[i] || "").length;
              if (len > colWidths[i]) colWidths[i] = len;
            }
          }

          const pad = (s: string, w: number) =>
            s + " ".repeat(Math.max(0, w - s.length));
          // GFM tables always use the first row as header (prevents phantom empty header rows)
          const headerRow = rows[0];
          const bodyRows = rows.slice(1);

          let out = "\n";
          out += `| ${Array.from({ length: columnCount }, (_, i) => pad(headerRow[i] || "", colWidths[i])).join(" | ")} |\n`;
          out += `| ${colWidths.map((w) => "-".repeat(Math.max(3, w))).join(" | ")} |\n`;
          for (const r of bodyRows) {
            out += `| ${Array.from({ length: columnCount }, (_, i) => pad(r[i] || "", colWidths[i])).join(" | ")} |\n`;
          }
          return out;
        },
      }).configure({
        resizable: false,
        HTMLAttributes: {
          class: "not-prose",
        },
      }),
      TableKit.configure({
        table: false,
      }),
      Frontmatter,
      Markdown.configure({}),
      SearchHighlight.configure({
        matches: [],
        currentIndex: 0,
      }),
      SlashCommand,
      Wikilink,
      WikilinkSuggestion,
      TagHighlight,
    ],
    editorProps: {
      attributes: {
        class:
          "prose prose-lg dark:prose-invert max-w-3xl mx-auto focus:outline-none min-h-full px-6 pt-8 pb-24",
        spellcheck: String(spellCheck),
        autocorrect: "on",
        autocapitalize: "sentences",
      },
      // Serialize copied text as markdown instead of plain text
      clipboardTextSerializer: (slice) => {
        const fallback = slice.content.textBetween(
          0,
          slice.content.size,
          "\n\n",
        );
        const currentEditor = editorRef.current;
        const manager = currentEditor?.storage.markdown?.manager;
        if (!currentEditor || !manager) return fallback;
        try {
          const doc = currentEditor.schema.topNodeType.create(
            null,
            slice.content,
          );
          return manager.serialize(doc.toJSON());
        } catch {
          return fallback;
        }
      },
      // Trap Tab key inside the editor and support 2-space indent/outdent in code blocks
      handleKeyDown: (view, event) => {
        if (event.key === "Tab") {
          const currentEditor = editorRef.current;
          if (currentEditor?.isActive("codeBlock")) {
            event.preventDefault();
            event.stopPropagation();
            const { state } = view;
            const { from, to } = state.selection;
            if (event.shiftKey) {
              // Outdent up to 2 leading spaces at start of the current line
              const $from = state.selection.$from;
              const blockStart = $from.start();
              const textBefore = state.doc.textBetween(blockStart, from, "\n");
              const lastNewline = textBefore.lastIndexOf("\n");
              const lineStart = blockStart + lastNewline + 1;
              const linePrefix = state.doc.textBetween(
                lineStart,
                Math.min(lineStart + 2, state.doc.content.size),
                "\n",
              );
              const spacesToRemove = linePrefix.startsWith("  ")
                ? 2
                : linePrefix.startsWith(" ") || linePrefix.startsWith("\t")
                  ? 1
                  : 0;
              if (spacesToRemove > 0) {
                view.dispatch(
                  state.tr.delete(lineStart, lineStart + spacesToRemove),
                );
              }
            } else {
              view.dispatch(state.tr.insertText("  ", from, to));
            }
            return true;
          }
          // Allow default tab behavior (indent in lists, etc.)
          return false;
        }
        return false;
      },
      // Handle markdown and image paste
      handlePaste: (_view, event) => {
        const clipboardData = event.clipboardData;
        if (!clipboardData) return false;

        // Check for images first
        const items = Array.from(clipboardData.items);
        const imageItem = items.find((item) => item.type.startsWith("image/"));

        if (imageItem) {
          const blob = imageItem.getAsFile();
          if (blob) {
            // Convert blob to base64 and handle async operations
            const reader = new FileReader();
            reader.onload = async () => {
              const base64 = (reader.result as string).split(",")[1]; // Remove data:image/...;base64, prefix

              try {
                // Save clipboard image and store portable relative path (assets/...)
                const relativePath = await invoke<string>(
                  "save_clipboard_image",
                  { base64Data: base64 },
                );

                // Insert image using relative path (resolved at render time in ResizableImage)
                editorRef.current
                  ?.chain()
                  .focus()
                  .setImage({ src: relativePath })
                  .run();
              } catch (error) {
                console.error("Failed to paste image:", error);
                toast.error("Failed to paste image");
              }
            };
            reader.onerror = () => {
              console.error("Failed to read clipboard image:", reader.error);
              toast.error("Failed to read clipboard image");
            };
            reader.readAsDataURL(blob);
            return true; // Handled
          }
        }

        // Handle markdown text paste
        const html = clipboardData.getData("text/html");
        const text = clipboardData.getData("text/plain");
        if (!text) return false;

        // Inside code blocks or frontmatter, always paste raw plain text verbatim
        const currentEditor = editorRef.current;
        if (!currentEditor) return false;
        if (
          currentEditor.isActive("codeBlock") ||
          currentEditor.isActive("frontmatter")
        ) {
          return false;
        }

        // Let ProseMirror handle rich HTML pastes (from AlderPad itself, web pages, Docs, Slack)
        // natively so inline copies don't shatter paragraphs or lose HTML formatting
        if (html && html.trim().length > 0) {
          return false;
        }

        // Check if plain text looks like markdown (including inline links, highlights, and wikilinks)
        const markdownPatterns =
          /^#{1,6}\s|^\s*[-*+]\s|^\s*\d+\.\s|^\s*>\s|```|\[[^\]]+\]\([^)]+\)|!\[[^\]]*\]\([^)]+\)|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=\n]+==|\[\[[^\]]+\]\]|^\s*[-*_]{3,}\s*$|^\|.+\|/m;
        if (!markdownPatterns.test(text)) {
          // Not markdown, let TipTap handle it normally
          return false;
        }

        const manager = currentEditor.storage.markdown?.manager;
        if (manager && typeof manager.parse === "function") {
          try {
            const parsed = manager.parse(text);
            if (parsed) {
              // Unwrap single-paragraph inline markdown so pasting **bold** or [link](url)
              // mid-sentence inserts inline instead of splitting into 3 paragraphs
              const content =
                parsed.type === "doc" &&
                Array.isArray(parsed.content) &&
                parsed.content.length === 1 &&
                parsed.content[0]?.type === "paragraph" &&
                Array.isArray(parsed.content[0].content) &&
                !text.includes("\n")
                  ? parsed.content[0].content
                  : parsed;
              currentEditor.commands.insertContent(content);
              return true;
            }
          } catch {
            // Fall back to default paste behavior
          }
        }

        return false;
      },
      // Handle dragging image files directly onto the editor
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false;
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0) return false;

        const imageFiles = Array.from(files).filter((file) =>
          file.type.startsWith("image/"),
        );
        if (imageFiles.length === 0) return false;

        event.preventDefault();
        const dropCoords = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });

        void (async () => {
          for (const file of imageFiles) {
            try {
              const dataUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ""));
                reader.onerror = () =>
                  reject(reader.error || new Error("Failed to read file"));
                reader.readAsDataURL(file);
              });
              const base64 = dataUrl.split(",")[1];
              if (!base64) continue;
              const relativePath = await invoke<string>(
                "save_clipboard_image",
                { base64Data: base64 },
              );
              const currentEditor = editorRef.current;
              if (!currentEditor) continue;
              if (
                dropCoords &&
                dropCoords.pos >= 0 &&
                dropCoords.pos <= currentEditor.state.doc.content.size
              ) {
                currentEditor
                  .chain()
                  .focus()
                  .insertContentAt(dropCoords.pos, {
                    type: "image",
                    attrs: { src: relativePath },
                  })
                  .run();
              } else {
                currentEditor
                  .chain()
                  .focus()
                  .setImage({ src: relativePath })
                  .run();
              }
            } catch (error) {
              console.error("Failed to drop image:", error);
              toast.error("Failed to add dropped image");
            }
          }
        })();

        return true;
      },
    },
    onCreate: ({ editor: editorInstance }) => {
      editorRef.current = editorInstance;
      setWordCount(countWords(editorInstance.getText()));
    },
    onUpdate: ({ editor: editorInstance }) => {
      setWordCount(countWords(editorInstance.getText()));
      if (searchOpenRef.current) {
        setSearchDocRevision((v) => v + 1);
      }
      if (isLoadingRef.current || sourceModeRef.current) return;
      scheduleSave();
    },
    onSelectionUpdate: () => {
      // Trigger re-render to update toolbar active states
      setSelectionKey((k) => k + 1);
    },
    // Prevent flash of unstyled content during initial render
    immediatelyRender: false,
  });

  // Track which note's content is currently loaded in the editor
  const loadedNoteIdRef = useRef<string | null>(null);
  // Track the modified timestamp of the loaded content
  const loadedModifiedRef = useRef<number | null>(null);
  // Track the last save (note ID and content) to detect our own saves vs external changes
  const lastSaveRef = useRef<{ noteId: string; content: string } | null>(null);
  // Track reloadVersion to detect manual refreshes
  const lastReloadVersionRef = useRef(reloadVersion);

  // Sync spellcheck attribute live when toggled in Settings
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dom.setAttribute("spellcheck", String(spellCheck));
  }, [editor, spellCheck]);

  // Notify parent component when editor is ready (and clear on unmount)
  useEffect(() => {
    onEditorReady?.(editor);
    return () => {
      onEditorReady?.(null);
    };
  }, [editor, onEditorReady]);

  // Sync notes list into editor storage for wikilink autocomplete & resolved/unresolved decorations
  useEffect(() => {
    if (!editor || !notes) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const storage = (editor.storage as any).wikilink as
      | WikilinkStorage
      | undefined;
    if (storage) {
      storage.notes = notes;
      // Trigger decoration refresh so unresolved/resolved wikilink styling updates live
      editor.view.dispatch(editor.state.tr.setMeta("wikilinkNotesUpdated", true));
    }
  }, [editor, notes]);

  // Search navigation functions (defined after editor is created)
  const goToNextMatch = useCallback(() => {
    if (searchMatches.length === 0) return;
    const nextIndex = (currentMatchIndex + 1) % searchMatches.length;
    setCurrentMatchIndex(nextIndex);
    if (sourceMode) {
      highlightSourceMatch(searchMatches, nextIndex);
    } else if (editor) {
      updateSearchDecorations(searchMatches, nextIndex, editor);
    }
  }, [
    searchMatches,
    currentMatchIndex,
    sourceMode,
    highlightSourceMatch,
    editor,
    updateSearchDecorations,
  ]);

  const goToPreviousMatch = useCallback(() => {
    if (searchMatches.length === 0) return;
    const prevIndex =
      (currentMatchIndex - 1 + searchMatches.length) % searchMatches.length;
    setCurrentMatchIndex(prevIndex);
    if (sourceMode) {
      highlightSourceMatch(searchMatches, prevIndex);
    } else if (editor) {
      updateSearchDecorations(searchMatches, prevIndex, editor);
    }
  }, [
    searchMatches,
    currentMatchIndex,
    sourceMode,
    highlightSourceMatch,
    editor,
    updateSearchDecorations,
  ]);

  // Handle search query change
  const handleSearchChange = useCallback((query: string) => {
    setSearchQuery(query);
  }, []);

  // Debounced search effect (supports both TipTap WYSIWYG and Raw Source Mode, plus live doc refresh)
  useEffect(() => {
    if (!searchOpen || !searchQuery.trim()) {
      lastScrolledQueryRef.current = "";
      setSearchMatches([]);
      setCurrentMatchIndex(0);
      // Clear decorations when search is empty
      if (editor && !sourceMode) {
        updateSearchDecorations([], 0, editor, false);
      }
      return;
    }

    const shouldScroll = lastScrolledQueryRef.current !== searchQuery;

    const timer = setTimeout(() => {
      lastScrolledQueryRef.current = searchQuery;
      if (sourceMode) {
        const matches = findSourceMatches(searchQuery, sourceContentRef.current);
        setSearchMatches(matches);
        setCurrentMatchIndex((prev) => {
          const nextIdx =
            matches.length === 0 ? 0 : Math.min(prev, matches.length - 1);
          highlightSourceMatch(matches, nextIdx, shouldScroll);
          return nextIdx;
        });
        return;
      }
      if (!editor) return;
      const matches = findMatches(searchQuery, editor);
      setSearchMatches(matches);
      setCurrentMatchIndex((prev) => {
        const nextIdx =
          matches.length === 0 ? 0 : Math.min(prev, matches.length - 1);
        updateSearchDecorations(matches, nextIdx, editor, shouldScroll);
        return nextIdx;
      });
    }, 120);

    return () => clearTimeout(timer);
  }, [
    searchOpen,
    searchQuery,
    searchDocRevision,
    sourceMode,
    sourceContent,
    editor,
    findMatches,
    findSourceMatches,
    highlightSourceMatch,
    updateSearchDecorations,
  ]);

  // Handle clicks on wikilinks and external links
  useEffect(() => {
    if (!editor) return;

    const handleEditorClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;

      // Check for inline #tag click (when not selecting text)
      const tagEl = target.closest<HTMLElement>("[data-tag]");
      if (tagEl && (!isSpecialMode || isSplitPane)) {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) {
          const tag = tagEl.getAttribute("data-tag");
          if (tag) {
            e.preventDefault();
            window.dispatchEvent(
              new CustomEvent("filter-by-tag", { detail: tag }),
            );
            return;
          }
        }
      }

      // Check for wikilink click first (no modifier key required)
      const wikilinkEl = target.closest("[data-wikilink]");
      if (wikilinkEl) {
        e.preventDefault();
        const noteTitle = wikilinkEl.getAttribute("data-note-title");
        const currentNotes = notesRef.current;
        if (noteTitle && currentNotes) {
          const { parsed, note } = resolveWikilink(noteTitle, currentNotes);
          if (note) {
            void notesCtxRef.current?.selectNote(note.id);
          } else if (parsed.heading && !parsed.target) {
            const targetSlug = slugifyHeading(parsed.heading);
            if (targetSlug) {
              const headings = editor.view.dom.querySelectorAll(
                "h1, h2, h3, h4, h5, h6",
              );
              for (const h of headings) {
                if (slugifyHeading(h.textContent ?? "") === targetSlug) {
                  h.scrollIntoView({ behavior: "smooth", block: "start" });
                  break;
                }
              }
            }
          } else if (parsed.target) {
            const createLinkedNote = () => {
              const cleanTarget = parsed.target
                .replace(/^\/+|\/+$/g, "")
                .replace(/\.md$/i, "");
              const targetSlash = cleanTarget.lastIndexOf("/");
              const explicitFolder =
                targetSlash > 0 ? cleanTarget.slice(0, targetSlash) : undefined;
              const leafTitle =
                targetSlash > 0
                  ? cleanTarget.slice(targetSlash + 1)
                  : cleanTarget;

              let folder = explicitFolder;
              if (!folder) {
                const currentId = currentNoteIdRef.current;
                const lastSlash = currentId?.lastIndexOf("/") ?? -1;
                const parentFolder =
                  lastSlash > 0 ? currentId!.substring(0, lastSlash) : undefined;
                // Never nest regular linked notes inside the Daily folder
                folder =
                  parentFolder &&
                  parentFolder.toLowerCase() !== "daily" &&
                  !parentFolder.toLowerCase().startsWith("daily/")
                    ? parentFolder
                    : undefined;
              }
              void notesCtxRef.current?.createNoteWithContent(
                `# ${leafTitle}\n\n`,
                folder,
              );
            };
            if (e.metaKey || e.ctrlKey) {
              createLinkedNote();
            } else {
              toast(`"${parsed.display}" doesn't exist yet`, {
                action: {
                  label: "Create Note",
                  onClick: createLinkedNote,
                },
              });
            }
          }
        }
        return;
      }

      // Prevent links from opening unless Cmd/Ctrl+Click (or internal #heading anchor)
      const link = target.closest("a");
      if (link) {
        e.preventDefault();
        const rawHref = (link.getAttribute("href") ?? "").trim();
        // Smooth-scroll to matching heading on click for inline TOC (#slug) links
        if (rawHref.startsWith("#")) {
          let targetSlug = rawHref.slice(1);
          try {
            targetSlug = decodeURIComponent(targetSlug);
          } catch {
            // Keep raw slug on malformed percent-encoding
          }
          targetSlug = targetSlug.toLowerCase();
          if (targetSlug) {
            let foundPos: number | null = null;
            editor.state.doc.descendants((node, pos) => {
              if (foundPos !== null) return false;
              if (node.type.name === "heading") {
                if (slugifyHeading(node.textContent) === targetSlug) {
                  foundPos = pos + 1;
                  return false;
                }
              }
              return true;
            });
            if (foundPos !== null) {
              try {
                const { node } = editor.view.domAtPos(foundPos);
                const el =
                  node.nodeType === Node.ELEMENT_NODE
                    ? (node as HTMLElement)
                    : node.parentElement;
                el?.scrollIntoView({ behavior: "smooth", block: "start" });
              } catch {
                // ignore scroll lookup error
              }
            }
          }
          return;
        }
        if ((e.metaKey || e.ctrlKey) && rawHref) {
          // Local file attachments in assets/
          if (rawHref.startsWith("assets/")) {
            invoke("open_asset_file", { relativePath: rawHref }).catch(
              (error) => {
                console.error("Failed to open attached file:", error);
                toast.error(
                  typeof error === "string"
                    ? error
                    : "Failed to open attached file",
                );
              },
            );
            return;
          }
          // Web / mailto links
          const normalizedHref = normalizeUrl(rawHref);
          const safeHref = getSafeExternalUrl(normalizedHref);
          if (safeHref) {
            invoke("open_url_safe", { url: safeHref }).catch((error) =>
              console.error("Failed to open link:", error),
            );
          } else {
            toast.error("Cannot open links with this URL scheme");
          }
        }
      }
    };

    const editorElement = editor.view.dom;
    editorElement.addEventListener("click", handleEditorClick);

    return () => {
      editorElement.removeEventListener("click", handleEditorClick);
    };
  }, [editor, isSpecialMode, isSplitPane]);

  // Load note content when the current note changes
  useEffect(() => {
    // Skip if no note or editor
    if (!currentNote || !editor) {
      return;
    }

    const isSameNote = currentNote.id === loadedNoteIdRef.current;

    // Detect rename BEFORE flush to prevent stale-ID saves from creating duplicates.
    // When a save renames the file (title changed), the ID changes but we're still
    // editing the same note. Update loadedNoteIdRef first so any flush uses the new ID.
    if (!isSameNote) {
      const lastSave = lastSaveRef.current;
      if (
        lastSave?.noteId === loadedNoteIdRef.current &&
        lastSave?.content === currentNote.content
      ) {
        loadedNoteIdRef.current = currentNote.id;
        loadedModifiedRef.current = currentNote.modified;
        lastSaveRef.current = null;
        // If user typed during the rename (WYSIWYG or Source Mode), flush with the now-correct ID
        if (needsSaveRef.current || sourceNeedsSaveRef.current) {
          flushPendingSave();
        }
        return;
      }
    }

    // Flush any pending save (WYSIWYG or Source Mode) before switching to a different note
    if (!isSameNote && (needsSaveRef.current || sourceNeedsSaveRef.current)) {
      flushPendingSave();
    }
    // Reset source mode when genuinely switching notes (renames return early above)
    if (!isSameNote) {
      setSourceMode(false);
      sourceNeedsSaveRef.current = false;
      if (sourceTimeoutRef.current) {
        clearTimeout(sourceTimeoutRef.current);
        sourceTimeoutRef.current = null;
      }
    }
    // Check if this is a manual reload (user clicked Refresh button or pressed Cmd+R)
    const isManualReload = reloadVersion !== lastReloadVersionRef.current;

    if (isSameNote) {
      if (isManualReload) {
        // Manual reload (Refresh / Cmd+R / AI Edit) - update BOTH TipTap AND Source Mode
        lastReloadVersionRef.current = reloadVersion;
        loadedModifiedRef.current = currentNote.modified;
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }
        needsSaveRef.current = false;
        if (sourceTimeoutRef.current) {
          clearTimeout(sourceTimeoutRef.current);
          sourceTimeoutRef.current = null;
        }
        sourceNeedsSaveRef.current = false;
        sourceContentRef.current = currentNote.content;
        setSourceContent(currentNote.content);
        setWordCount(countWords(currentNote.content));
        isLoadingRef.current = true;
        const manager = editor.storage.markdown?.manager;
        if (manager) {
          try {
            const parsed = manager.parse(currentNote.content);
            editor.commands.setContent(parsed);
          } catch {
            editor.commands.setContent(currentNote.content);
          }
        } else {
          editor.commands.setContent(currentNote.content);
        }
        isLoadingRef.current = false;
        return;
      }
      // Just a save - update refs but don't reload content
      loadedModifiedRef.current = currentNote.modified;
      return;
    }

    // Dismiss any lingering LinkEditor / EmojiPicker tippy popups on note switch
    if (linkPopupRef.current) {
      linkPopupRef.current.destroy();
      linkPopupRef.current = null;
    }
    if (emojiPopupRef.current) {
      emojiPopupRef.current.destroy();
      emojiPopupRef.current = null;
    }

    const isNewNote = loadedNoteIdRef.current === null;
    const wasEmpty = !isNewNote && currentNote.content?.trim() === "";
    const loadingNoteId = currentNote.id;

    loadedNoteIdRef.current = loadingNoteId;
    loadedModifiedRef.current = currentNote.modified;
    lastReloadVersionRef.current = reloadVersion;

    isLoadingRef.current = true;

    // Blur editor before setting content to prevent ghost cursor
    editor.commands.blur();

    // Parse markdown and set content
    const manager = editor.storage.markdown?.manager;
    if (manager) {
      try {
        const parsed = manager.parse(currentNote.content);
        editor.commands.setContent(parsed);
      } catch {
        // Fallback to plain text if parsing fails
        editor.commands.setContent(currentNote.content);
      }
    } else {
      editor.commands.setContent(currentNote.content);
    }

    // Scroll to top after content is set (must be after setContent to work reliably)
    scrollContainerRef.current?.scrollTo(0, 0);

    // Capture note ID to check in RAF callback - prevents race condition
    // if user switches notes quickly before RAF fires
    requestAnimationFrame(() => {
      // Bail if a different note started loading
      if (loadedNoteIdRef.current !== loadingNoteId) {
        return;
      }

      // Scroll again in RAF to ensure it takes effect after DOM updates
      scrollContainerRef.current?.scrollTo(0, 0);

      isLoadingRef.current = false;

      if (consumePendingNewNote?.(loadingNoteId)) {
        if (!focusAndSelectTitle(editor)) {
          editor.commands.focus("start");
        }
        return;
      }

      // For brand new empty notes, focus and select all so user can start typing
      // Skip if the note list has focus (e.g. keyboard navigation with arrow keys)
      if ((isNewNote || wasEmpty) && currentNote.content.trim() === "") {
        const noteListFocused =
          document.activeElement?.closest("[data-note-list]");
        if (!noteListFocused) {
          editor
            .chain()
            .focus("start")
            .command(({ tr }) => {
              tr.setMeta("suppressBubbleMenu", true);
              return true;
            })
            .selectAll()
            .run();
        }
      }
      // For existing notes, don't auto-focus - let user click where they want
    });
  }, [
    currentNote,
    editor,
    flushPendingSave,
    reloadVersion,
    consumePendingNewNote,
  ]);

  // Scroll to top on mount (e.g., when returning from settings)
  useEffect(() => {
    scrollContainerRef.current?.scrollTo(0, 0);
  }, []);

  // Cleanup on unmount - flush pending saves (both WYSIWYG and Source Mode)
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      if (sourceTimeoutRef.current) {
        clearTimeout(sourceTimeoutRef.current);
        sourceTimeoutRef.current = null;
      }
      const noteIdToSave = loadedNoteIdRef.current;
      // Flush any pending save before unmounting using latest saveNoteRef & noteId
      if (sourceNeedsSaveRef.current && noteIdToSave) {
        sourceNeedsSaveRef.current = false;
        const content = sourceContentRef.current;
        lastSaveRef.current = { noteId: noteIdToSave, content };
        void saveNoteRef.current(content, noteIdToSave);
      } else if (needsSaveRef.current && editorRef.current && noteIdToSave) {
        needsSaveRef.current = false;
        const manager = editorRef.current.storage.markdown?.manager;
        const markdown = manager
          ? manager.serialize(editorRef.current.getJSON())
          : editorRef.current.getText();
        lastSaveRef.current = { noteId: noteIdToSave, content: markdown };
        // Fire and forget - save will complete in background
        void saveNoteRef.current(markdown, noteIdToSave);
      }
      if (linkPopupRef.current) {
        linkPopupRef.current.destroy();
      }
      if (emojiPopupRef.current) {
        emojiPopupRef.current.destroy();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only run cleanup on unmount, not when saveNote changes

  // Link handlers - show inline popup at cursor position
  const handleAddLink = useCallback(() => {
    if (!editor) return;

    // Destroy existing popup if any
    if (linkPopupRef.current) {
      linkPopupRef.current.destroy();
      linkPopupRef.current = null;
    }

    // Get existing link URL if cursor is on a link
    const existingUrl = editor.getAttributes("link").href || "";

    // Get selection bounds for popup placement using DOM Range for accurate multi-line support
    const { from, to } = editor.state.selection;
    const hasSelection = from !== to;

    // Create a virtual element at the selection for tippy to anchor to
    const virtualElement = {
      getBoundingClientRect: () => {
        // For selections with text, use DOM Range for accurate bounds
        if (hasSelection) {
          const startPos = editor.view.domAtPos(from);
          const endPos = editor.view.domAtPos(to);

          if (startPos && endPos) {
            try {
              const range = document.createRange();
              range.setStart(startPos.node, startPos.offset);
              range.setEnd(endPos.node, endPos.offset);
              return range.getBoundingClientRect();
            } catch (e) {
              // Fallback if range creation fails
              console.error("Range creation failed:", e);
            }
          }
        }

        // For collapsed cursor, use coordsAtPos with proper viewport positioning
        const coords = editor.view.coordsAtPos(from);

        // Create a DOMRect-like object with proper positioning
        return {
          width: 2,
          height: 20,
          top: coords.top,
          left: coords.left,
          right: coords.right,
          bottom: coords.bottom,
          x: coords.left,
          y: coords.top,
          toJSON: () => ({}),
        } as DOMRect;
      },
    };

    // If cursor is inside an existing link without an explicit selection, extract its text so user can edit it too
    let existingLinkText: string | undefined;
    if (existingUrl && !hasSelection) {
      const { $from } = editor.state.selection;
      const parent = $from.parent;
      const parentStart = $from.start();
      const linkType = editor.schema.marks.link;
      let linkFrom = from;
      let linkTo = to;
      parent.forEach((child, offset) => {
        const childStart = parentStart + offset;
        const childEnd = childStart + child.nodeSize;
        if (
          childStart <= from &&
          childEnd >= from &&
          child.marks.some(
            (m) => m.type === linkType && m.attrs.href === existingUrl,
          )
        ) {
          linkFrom = childStart;
          linkTo = childEnd;
        }
      });
      existingLinkText = editor.state.doc.textBetween(linkFrom, linkTo, " ");
    }

    // Create the link editor component
    const component = new ReactRenderer(LinkEditor, {
      props: {
        initialUrl: existingUrl,
        // Show text input when there's no selection (both new links and editing existing links)
        initialText: hasSelection ? undefined : (existingLinkText ?? ""),
        onSubmit: (url: string, text?: string) => {
          const normalizedUrl = normalizeUrl(url);
          if (normalizedUrl) {
            const isSafe =
              normalizedUrl.startsWith("#") ||
              (/^assets\//i.test(normalizedUrl) &&
                isSafeRelativeAssetPath(normalizedUrl)) ||
              isAllowedUrlScheme(normalizedUrl);
            if (!isSafe) {
              toast.error("Cannot add links with this URL scheme");
              return;
            }
            if (text !== undefined) {
              const displayText = text.trim() || url.trim() || normalizedUrl;
              if (existingUrl && !hasSelection) {
                editor
                  .chain()
                  .focus()
                  .extendMarkRange("link")
                  .insertContent({
                    type: "text",
                    text: displayText,
                    marks: [{ type: "link", attrs: { href: normalizedUrl } }],
                  })
                  .run();
              } else {
                editor
                  .chain()
                  .focus()
                  .insertContent({
                    type: "text",
                    text: displayText,
                    marks: [{ type: "link", attrs: { href: normalizedUrl } }],
                  })
                  .run();
              }
            } else {
              // Has selection - apply link to selection
              editor
                .chain()
                .focus()
                .extendMarkRange("link")
                .setLink({ href: normalizedUrl })
                .run();
            }
          } else {
            editor.chain().focus().extendMarkRange("link").unsetLink().run();
          }
          linkPopupRef.current?.destroy();
          linkPopupRef.current = null;
        },
        onRemove: () => {
          editor.chain().focus().extendMarkRange("link").unsetLink().run();
          linkPopupRef.current?.destroy();
          linkPopupRef.current = null;
        },
        onCancel: () => {
          editor.commands.focus();
          linkPopupRef.current?.destroy();
          linkPopupRef.current = null;
        },
      },
      editor,
    });

    // Create tippy popup
    linkPopupRef.current = tippy(document.body, {
      getReferenceClientRect: () =>
        virtualElement.getBoundingClientRect() as DOMRect,
      appendTo: () => document.body,
      content: component.element,
      showOnCreate: true,
      interactive: true,
      trigger: "manual",
      placement: "bottom-start",
      offset: [0, 8],
      popperOptions: {
        modifiers: [
          {
            name: "flip",
            options: { fallbackPlacements: ["top-start", "bottom-end", "top-end"] },
          },
          {
            name: "preventOverflow",
            options: { padding: 8 },
          },
        ],
      },
      onClickOutside: (instance, event) => {
        instance.destroy();
        linkPopupRef.current = null;
        if ((event.target as HTMLElement | null)?.closest(".ProseMirror")) {
          editor.commands.focus();
        }
      },
      onDestroy: () => {
        component.destroy();
      },
    });
  }, [editor]);

  // Image handler
  const handleAddImage = useCallback(async () => {
    if (!editor) return;
    const selected = await openDialog({
      multiple: false,
      filters: [
        {
          name: "Images",
          extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"],
        },
      ],
    });
    if (selected) {
      try {
        // Copy image to assets folder and store portable relative path (assets/filename.ext)
        const relativePath = await invoke<string>("copy_image_to_assets", {
          sourcePath: selected as string,
        });

        // Insert image using relative path (resolved at render time in ResizableImage)
        editor.chain().focus().setImage({ src: relativePath }).run();
      } catch (error) {
        console.error("Failed to add image:", error);
        toast.error("Failed to add image");
      }
    }
  }, [editor]);

  // Attach any local file to assets/ and insert a clickable Markdown link
  const handleAttachFile = useCallback(async () => {
    if (!editor) return;
    const selected = await openDialog({
      multiple: false,
    });
    if (selected) {
      try {
        const attached = await invoke<{
          relativePath: string;
          displayName: string;
        }>("copy_file_to_assets", {
          sourcePath: selected as string,
        });

        editor
          .chain()
          .focus()
          .insertContent([
            {
              type: "text",
              text: `📎 ${attached.displayName}`,
              marks: [{ type: "link", attrs: { href: attached.relativePath } }],
            },
            { type: "text", text: " " },
          ])
          .run();
        toast.success(`Attached "${attached.displayName}"`);
      } catch (error) {
        console.error("Failed to attach file:", error);
        toast.error(
          typeof error === "string" ? error : "Failed to attach file",
        );
      }
    }
  }, [editor]);

  // Inline Emoji Picker anchored at cursor position
  const handleOpenEmojiPicker = useCallback(() => {
    if (!editor) return;

    if (emojiPopupRef.current) {
      emojiPopupRef.current.destroy();
      emojiPopupRef.current = null;
    }

    const { from } = editor.state.selection;
    const coords = editor.view.coordsAtPos(from);
    const virtualElement = {
      getBoundingClientRect: () => ({
        width: 0,
        height: coords.bottom - coords.top,
        top: coords.top,
        bottom: coords.bottom,
        left: coords.left,
        right: coords.right,
        x: coords.left,
        y: coords.top,
        toJSON: () => {},
      }),
    };

    const component = new ReactRenderer(EmojiPicker, {
      props: {
        onSelect: (emoji: string) => {
          editor.chain().focus().insertContent(emoji).run();
          emojiPopupRef.current?.destroy();
          emojiPopupRef.current = null;
        },
        onCancel: () => {
          editor.commands.focus();
          emojiPopupRef.current?.destroy();
          emojiPopupRef.current = null;
        },
      },
      editor,
    });

    emojiPopupRef.current = tippy(document.body, {
      getReferenceClientRect: () =>
        virtualElement.getBoundingClientRect() as DOMRect,
      appendTo: () => document.body,
      content: component.element,
      showOnCreate: true,
      interactive: true,
      trigger: "manual",
      placement: "bottom-start",
      offset: [0, 6],
      popperOptions: {
        modifiers: [
          {
            name: "flip",
            options: { fallbackPlacements: ["top-start"] },
          },
        ],
      },
      onClickOutside: (instance, event) => {
        instance.destroy();
        emojiPopupRef.current = null;
        if ((event.target as HTMLElement | null)?.closest(".ProseMirror")) {
          editor.commands.focus();
        }
      },
      onDestroy: () => {
        component.destroy();
      },
    });
  }, [editor]);

  // Listen for slash command actions (image, file attachment, web link, emoji picker)
  useEffect(() => {
    const onImage = () => {
      if (!editor?.isFocused) return;
      void handleAddImage();
    };
    const onFile = () => {
      if (!editor?.isFocused) return;
      void handleAttachFile();
    };
    const onLink = () => {
      if (!editor?.isFocused) return;
      requestAnimationFrame(() => handleAddLink());
    };
    const onEmoji = () => {
      if (!editor?.isFocused) return;
      requestAnimationFrame(() => handleOpenEmojiPicker());
    };

    window.addEventListener("slash-command-image", onImage);
    window.addEventListener("slash-command-file", onFile);
    window.addEventListener("slash-command-link", onLink);
    window.addEventListener("slash-command-emoji", onEmoji);
    return () => {
      window.removeEventListener("slash-command-image", onImage);
      window.removeEventListener("slash-command-file", onFile);
      window.removeEventListener("slash-command-link", onLink);
      window.removeEventListener("slash-command-emoji", onEmoji);
    };
  }, [editor, handleAddImage, handleAttachFile, handleAddLink, handleOpenEmojiPicker]);

  // Keyboard shortcut to add link (only when this editor is focused)
  useEffect(() => {
    if (!editor) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("[data-shortcut-recording='true']")) return;
      if (matchesShortcut(e, getShortcut("addLink"))) {
        const target = e.target as HTMLElement;
        if (editor.view.dom.contains(target)) {
          e.preventDefault();
          handleAddLink();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleAddLink, editor, getShortcut]);

  // Keyboard shortcut to open copy & export menu
  useEffect(() => {
    if (isSplitPane) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("[data-shortcut-recording='true']")) return;
      if (matchesShortcut(e, getShortcut("copyExport")) && currentNoteIdRef.current) {
        e.preventDefault();
        setCopyMenuOpen(true);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [getShortcut, isSplitPane]);

  // Open and focus editor search (supports repeated Find shortcut)
  const openEditorSearch = useCallback(() => {
    setSearchOpen(true);
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, []);

  // Find in note / Find & replace (works when document/editor area is focused)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("[data-shortcut-recording='true']")) return;
      const openFind = matchesShortcut(e, getShortcut("findInNote"));
      const openReplace = matchesShortcut(e, getShortcut("findAndReplace"));
      if (openFind || openReplace) {
        if (!currentNote || !editor) return;

        const target = e.target as HTMLElement;
        const tagName = target.tagName.toLowerCase();

        // Don't intercept if user is in an input/textarea (except the editor itself, source editor, or search toolbar)
        if (
          (tagName === "input" || tagName === "textarea") &&
          !target.closest(".ProseMirror") &&
          !target.closest("[data-source-editor]") &&
          !target.closest(".search-toolbar-container")
        ) {
          return;
        }

        // Don't intercept if in sidebar
        if (target.closest("[data-sidebar]")) {
          return;
        }

        // Scope Find shortcut to the focused pane when split view is open
        const inSplitPane = Boolean(target.closest("[data-split-pane]"));
        if (isSplitPane) {
          if (!inSplitPane) return;
        } else if (inSplitPane) {
          return;
        }

        // Open search for the editor
        e.preventDefault();
        if (openReplace) {
          setIsReplaceOpen(true);
        }
        openEditorSearch();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [editor, currentNote, openEditorSearch, getShortcut, isSplitPane]);

  // Clear search on note switch
  useEffect(() => {
    if (currentNote?.id) {
      setSearchOpen(false);
      setSearchQuery("");
      setReplaceQuery("");
      setIsReplaceOpen(false);
      setSearchMatches([]);
      setCurrentMatchIndex(0);
      // Clear decorations
      if (editor) {
        updateSearchDecorations([], 0, editor);
      }
    }
  }, [currentNote?.id, editor, updateSearchDecorations]);

  // Listen for external flush-editor-save requests (AI Edit, folder switch, window close, rename)
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          resolve?: () => void;
          promises?: Promise<void>[];
        }>
      ).detail;
      const p = flushPendingSave();
      if (Array.isArray(detail?.promises)) {
        detail.promises.push(p);
      } else if (!isSplitPane && detail?.resolve) {
        void p.finally(() => {
          detail.resolve?.();
        });
      }
    };
    window.addEventListener("flush-editor-save", handler);
    return () => window.removeEventListener("flush-editor-save", handler);
  }, [flushPendingSave, isSplitPane]);

  // Helper: sync TipTap from Source Mode before HTML/RichText/PDF export so exports never use stale content
  const syncEditorFromSourceIfNeeded = useCallback(() => {
    if (!sourceMode || !editor) return;
    const raw = sourceContentRef.current;
    const manager = editor.storage.markdown?.manager;
    isLoadingRef.current = true;
    if (manager) {
      try {
        editor.commands.setContent(manager.parse(raw));
      } catch {
        editor.commands.setContent(raw);
      }
    } else {
      editor.commands.setContent(raw);
    }
    isLoadingRef.current = false;
  }, [sourceMode, editor]);

  // Copy handlers (always read live Source Mode content when in Source Mode)
  const handleCopyRichText = useCallback(async () => {
    if (!editor) return;
    try {
      syncEditorFromSourceIfNeeded();
      const markdown = sourceMode
        ? sourceContentRef.current
        : getMarkdown(editor);
      await copyAsRichText(editor, markdown);
      toast.success("Copied as rich text");
    } catch (error) {
      console.error("Failed to copy rich text:", error);
      toast.error("Failed to copy");
    }
  }, [editor, sourceMode, getMarkdown, syncEditorFromSourceIfNeeded]);

  const handleCopyMarkdown = useCallback(async () => {
    if (!editor) return;
    try {
      const markdown = sourceMode
        ? sourceContentRef.current
        : getMarkdown(editor);
      await invoke("copy_to_clipboard", { text: markdown });
      toast.success("Copied as Markdown");
    } catch (error) {
      console.error("Failed to copy markdown:", error);
      toast.error("Failed to copy");
    }
  }, [editor, sourceMode, getMarkdown]);

  const handleCopyPlainText = useCallback(async () => {
    if (!editor) return;
    try {
      const markdown = sourceMode
        ? sourceContentRef.current
        : getMarkdown(editor);
      const plainText = plainTextFromMarkdown(markdown);
      await invoke("copy_to_clipboard", { text: plainText });
      toast.success("Copied as plain text");
    } catch (error) {
      console.error("Failed to copy plain text:", error);
      toast.error("Failed to copy");
    }
  }, [editor, sourceMode, getMarkdown]);

  const handleCopyHtml = useCallback(async () => {
    if (!editor) return;
    try {
      syncEditorFromSourceIfNeeded();
      const html = editor.getHTML();
      await invoke("copy_to_clipboard", { text: html });
      toast.success("Copied as HTML");
    } catch (error) {
      console.error("Failed to copy HTML:", error);
      toast.error("Failed to copy");
    }
  }, [editor, syncEditorFromSourceIfNeeded]);

  // Download handlers
  const handleDownloadPdf = useCallback(async () => {
    if (!editor || !currentNote) return;
    try {
      if (sourceMode) {
        syncEditorFromSourceIfNeeded();
        setSourceMode(false);
        requestAnimationFrame(() => {
          void downloadPdf(editor, currentNote.title);
        });
        return;
      }
      await downloadPdf(editor, currentNote.title);
    } catch (error) {
      console.error("Failed to open print dialog:", error);
      toast.error("Failed to open print dialog");
    }
  }, [editor, currentNote, sourceMode, syncEditorFromSourceIfNeeded]);

  // Listen for Cmd+P print shortcut
  useEffect(() => {
    if (isSplitPane) return;
    const handler = () => handleDownloadPdf();
    window.addEventListener("print-note", handler);
    return () => window.removeEventListener("print-note", handler);
  }, [handleDownloadPdf, isSplitPane]);

  const handleDownloadHtml = useCallback(async () => {
    if (!editor || !currentNote) return;
    try {
      syncEditorFromSourceIfNeeded();
      const saved = await downloadHtml(editor, currentNote.title);
      if (saved) {
        toast.success("HTML saved successfully");
      }
    } catch (error) {
      console.error("Failed to export HTML:", error);
      toast.error("Failed to save HTML");
    }
  }, [editor, currentNote, syncEditorFromSourceIfNeeded]);

  const handleDownloadMarkdown = useCallback(async () => {
    if (!editor || !currentNote) return;
    try {
      const markdown = sourceMode
        ? sourceContentRef.current
        : getMarkdown(editor);
      const saved = await downloadMarkdown(markdown, currentNote.title);
      if (saved) {
        toast.success("Markdown saved successfully");
      }
    } catch (error) {
      console.error("Failed to download markdown:", error);
      toast.error("Failed to save markdown");
    }
  }, [editor, currentNote, sourceMode, getMarkdown]);

  // Toggle source mode — computes anchor data and toggles state;
  // focus/scroll restoration happens in the useLayoutEffect below.
  const toggleSourceMode = useCallback(() => {
    if (!editor) return;
    const container = scrollContainerRef.current;

    if (!sourceMode) {
      // === Entering source mode (TipTap → textarea) ===
      // Blur any active input inside the editor (e.g. ToggleBlock summary) so its buffered value commits first
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && editor.view.dom.contains(activeEl) && activeEl !== editor.view.dom) {
        activeEl.blur();
      }
      // Cancel any pending WYSIWYG autosave timer and carry its dirty state into Source Mode
      const hadPendingSave = needsSaveRef.current;
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      needsSaveRef.current = false;
      if (linkPopupRef.current) {
        linkPopupRef.current.destroy();
        linkPopupRef.current = null;
      }
      if (emojiPopupRef.current) {
        emojiPopupRef.current.destroy();
        emojiPopupRef.current = null;
      }
      const md = getMarkdown(editor);

      // Find which top-level block is at the viewport top
      let topBlockIndex = 0;
      if (container) {
        const rect = container.getBoundingClientRect();
        try {
          const topPos = editor.view.posAtCoords({
            left: rect.left + rect.width / 2,
            top: rect.top + 10,
          });
          if (topPos) {
            const resolved = editor.state.doc.resolve(
              Math.min(topPos.pos, editor.state.doc.content.size),
            );
            topBlockIndex = resolved.index(0);
          }
        } catch {
          // posAtCoords can fail at edges
        }
      }

      // Find which block the cursor is in
      let cursorBlockIndex = 0;
      try {
        const { from } = editor.state.selection;
        const resolved = editor.state.doc.resolve(
          Math.min(from, editor.state.doc.content.size),
        );
        cursorBlockIndex = resolved.index(0);
      } catch {
        // resolve can fail at edges
      }

      sourceModeTransitionRef.current = { topBlockIndex, cursorBlockIndex, md };
      sourceContentRef.current = md;
      setSourceContent(md);
      sourceModeRef.current = true;
      setSourceMode(true);
      if (hadPendingSave && loadedNoteIdRef.current) {
        sourceNeedsSaveRef.current = true;
        const savingNoteId = loadedNoteIdRef.current;
        if (sourceTimeoutRef.current) {
          clearTimeout(sourceTimeoutRef.current);
        }
        sourceTimeoutRef.current = window.setTimeout(() => {
          sourceTimeoutRef.current = null;
          if (sourceNeedsSaveRef.current && loadedNoteIdRef.current === savingNoteId) {
            sourceNeedsSaveRef.current = false;
            lastSaveRef.current = { noteId: savingNoteId, content: sourceContentRef.current };
            void saveNoteRef.current(sourceContentRef.current, savingNoteId);
          }
        }, 300);
      }
    } else {
      // === Exiting source mode (textarea → TipTap) ===
      const textarea = container?.querySelector(
        "textarea",
      ) as HTMLTextAreaElement | null;

      // Find which block is at the top of the textarea and which has the cursor
      let topBlockIndex = 0;
      let cursorBlockIndex = 0;
      if (textarea) {
        const blockOffsets = getMarkdownBlockOffsets(sourceContent);
        const lineHeight =
          parseFloat(getComputedStyle(textarea).lineHeight) || 20;
        const topLine = Math.floor(textarea.scrollTop / lineHeight);
        const lines = sourceContent.split("\n");
        let charOffset = 0;
        for (let i = 0; i < Math.min(topLine, lines.length); i++) {
          charOffset += lines[i].length + 1;
        }
        for (let i = 0; i < blockOffsets.length; i++) {
          if (blockOffsets[i] <= charOffset) topBlockIndex = i;
          if (blockOffsets[i] <= textarea.selectionStart) cursorBlockIndex = i;
        }
      }

      sourceModeTransitionRef.current = { topBlockIndex, cursorBlockIndex };

      // Flush any pending source mode save before switching back to rich editor
      if (sourceTimeoutRef.current) {
        clearTimeout(sourceTimeoutRef.current);
        sourceTimeoutRef.current = null;
      }
      if (sourceNeedsSaveRef.current && loadedNoteIdRef.current) {
        sourceNeedsSaveRef.current = false;
        const noteIdToSave = loadedNoteIdRef.current;
        lastSaveRef.current = { noteId: noteIdToSave, content: sourceContent };
        void saveNoteRef.current(sourceContent, noteIdToSave);
      }

      // Parse and set content
      const manager = editor.storage.markdown?.manager;
      isLoadingRef.current = true;
      if (manager) {
        try {
          const parsed = manager.parse(sourceContent);
          editor.commands.setContent(parsed);
        } catch {
          editor.commands.setContent(sourceContent);
        }
      } else {
        editor.commands.setContent(sourceContent);
      }
      isLoadingRef.current = false;
      setSourceMode(false);
    }
  }, [editor, sourceMode, sourceContent, getMarkdown]);

  // Restore focus and scroll position after source mode transitions.
  // useLayoutEffect runs synchronously after React commits DOM changes,
  // guaranteeing the new textarea / EditorContent is mounted.
  useLayoutEffect(() => {
    let rafId: number | undefined;
    const transition = sourceModeTransitionRef.current;
    if (!transition) {
      return () => {};
    }
    sourceModeTransitionRef.current = null;

    const container = scrollContainerRef.current;

    if (sourceMode) {
      // Just entered source mode — focus textarea and scroll to anchor block
      const textarea = container?.querySelector(
        "textarea",
      ) as HTMLTextAreaElement | null;
      if (!textarea) return () => {};

      const md = transition.md || "";

      // Place cursor at the start of the same block in markdown
      const blockOffsets = getMarkdownBlockOffsets(md);
      const cursorPos =
        transition.cursorBlockIndex < blockOffsets.length
          ? blockOffsets[transition.cursorBlockIndex]
          : md.length;
      textarea.setSelectionRange(cursorPos, cursorPos);
      textarea.focus();

      if (transition.topBlockIndex < blockOffsets.length) {
        const charOffset = blockOffsets[transition.topBlockIndex];
        const linesBefore = md.slice(0, charOffset).split("\n").length - 1;
        const lineHeight =
          parseFloat(getComputedStyle(textarea).lineHeight) || 20;
        textarea.scrollTop = linesBefore * lineHeight;
      }
    } else if (editor) {
      // Just exited source mode — focus editor and scroll to anchor block.
      // Use rAF because EditorContent reattaches the ProseMirror view in
      // its own useEffect, which hasn't run yet during useLayoutEffect.
      rafId = requestAnimationFrame(() => {
        if (!editor.view?.dom?.isConnected) return;
        const doc = editor.state.doc;
        editor.commands.focus(
          blockIndexToPos(doc, transition.cursorBlockIndex),
        );

        // Scroll to anchor block
        const el = scrollContainerRef.current;
        if (el) {
          try {
            el.scrollTop = 0;
            const coords = editor.view.coordsAtPos(
              blockIndexToPos(doc, transition.topBlockIndex),
            );
            const containerRect = el.getBoundingClientRect();
            el.scrollTop = coords.top - containerRect.top;
          } catch {
            // coordsAtPos can fail if view isn't fully rendered
          }
        }
      });
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [sourceMode, editor]);

  // Listen for toggle-source-mode custom event (from App.tsx shortcut / command palette)
  useEffect(() => {
    if (isSplitPane) return;
    const handler = () => toggleSourceMode();
    window.addEventListener("toggle-source-mode", handler);
    return () => window.removeEventListener("toggle-source-mode", handler);
  }, [toggleSourceMode, isSplitPane]);

  // Auto-save in source mode with debounce
  const handleSourceChange = useCallback(
    (value: string) => {
      setSourceContent(value);
      sourceContentRef.current = value;
      setWordCount(countWords(value));
      if (sourceTimeoutRef.current) {
        clearTimeout(sourceTimeoutRef.current);
      }
      const savingNoteId = loadedNoteIdRef.current ?? currentNote?.id;
      if (!savingNoteId) return;
      sourceNeedsSaveRef.current = true;
      sourceTimeoutRef.current = window.setTimeout(async () => {
        if (loadedNoteIdRef.current !== savingNoteId || !sourceNeedsSaveRef.current) {
          return;
        }
        sourceNeedsSaveRef.current = false;
        setIsSaving(true);
        try {
          lastSaveRef.current = { noteId: savingNoteId, content: value };
          await saveNoteRef.current(value, savingNoteId);
        } catch (error) {
          console.error("Failed to save note:", error);
          toast.error("Failed to save note");
        } finally {
          setIsSaving(false);
        }
      }, 300);
    },
    [currentNote?.id],
  );

  // Replace current match (works in both WYSIWYG and Raw Markdown Source mode)
  const replaceCurrent = useCallback(
    (replaceText: string) => {
      if (!searchQuery.trim()) return;

      if (sourceMode) {
        const currentText = sourceContentRef.current;
        const currentMatches = findSourceMatches(searchQuery, currentText);
        if (currentMatches.length === 0) return;

        const safeIndex = Math.min(currentMatchIndex, currentMatches.length - 1);
        const match = currentMatches[safeIndex];
        if (!match) return;

        const nextText =
          currentText.slice(0, match.from) +
          replaceText +
          currentText.slice(match.to);
        handleSourceChange(nextText);

        const newMatches = findSourceMatches(searchQuery, nextText);
        setSearchMatches(newMatches);
        if (newMatches.length > 0) {
          const nextPos = match.from + replaceText.length;
          const nextIndex = newMatches.findIndex((m) => m.from >= nextPos);
          const resolvedIndex = nextIndex === -1 ? 0 : nextIndex;
          setCurrentMatchIndex(resolvedIndex);
          requestAnimationFrame(() =>
            highlightSourceMatch(newMatches, resolvedIndex),
          );
        } else {
          setCurrentMatchIndex(0);
        }
        return;
      }

      if (!editor) return;

      // Recompute from current doc state to avoid stale debounced matches.
      const currentMatches = findMatches(searchQuery, editor);
      if (currentMatches.length === 0) return;

      const safeIndex = Math.min(currentMatchIndex, currentMatches.length - 1);
      const match = currentMatches[safeIndex];
      if (!match) return;

      editor.view.dispatch(
        editor.state.tr.insertText(replaceText, match.from, match.to),
      );

      const newMatches = findMatches(searchQuery, editor);
      setSearchMatches(newMatches);

      if (newMatches.length > 0) {
        // Move to the first match after the replaced range.
        const nextPos = match.from + replaceText.length;
        const nextIndex = newMatches.findIndex((m) => m.from >= nextPos);
        const resolvedIndex = nextIndex === -1 ? 0 : nextIndex;
        setCurrentMatchIndex(resolvedIndex);
        updateSearchDecorations(newMatches, resolvedIndex, editor);
      } else {
        setCurrentMatchIndex(0);
        updateSearchDecorations([], 0, editor);
      }
    },
    [
      editor,
      sourceMode,
      searchQuery,
      currentMatchIndex,
      findMatches,
      findSourceMatches,
      handleSourceChange,
      highlightSourceMatch,
      updateSearchDecorations,
    ],
  );

  const replaceAll = useCallback(
    (replaceText: string) => {
      if (!searchQuery) return;

      if (sourceMode) {
        const currentText = sourceContentRef.current;
        const currentMatches = findSourceMatches(searchQuery, currentText);
        if (currentMatches.length === 0) return;

        let nextText = currentText;
        for (let i = currentMatches.length - 1; i >= 0; i--) {
          const match = currentMatches[i];
          nextText =
            nextText.slice(0, match.from) +
            replaceText +
            nextText.slice(match.to);
        }
        handleSourceChange(nextText);
        const newMatches = findSourceMatches(searchQuery, nextText);
        setSearchMatches(newMatches);
        setCurrentMatchIndex(0);
        return;
      }

      if (!editor) return;
      const currentMatches = findMatches(searchQuery, editor);
      if (currentMatches.length === 0) return;

      const tr = editor.state.tr;
      for (let i = currentMatches.length - 1; i >= 0; i--) {
        const match = currentMatches[i];
        tr.insertText(replaceText, match.from, match.to);
      }
      editor.view.dispatch(tr);

      const newMatches = findMatches(searchQuery, editor);
      setSearchMatches(newMatches);
      setCurrentMatchIndex(0);
      updateSearchDecorations(newMatches, 0, editor);
    },
    [
      editor,
      sourceMode,
      searchQuery,
      findMatches,
      findSourceMatches,
      handleSourceChange,
      updateSearchDecorations,
    ],
  );

  if (!currentNote) {
    // Preview mode: show loading state (content not yet loaded)
    if (previewMode) {
      return (
        <div className="flex-1 flex flex-col bg-bg">
          {!isWindows && (
            <div
              className="h-11 shrink-0 flex items-end px-4 pb-1"
              data-tauri-drag-region
            ></div>
          )}
          <div className="flex-1 flex items-center justify-center">
            <SpinnerIcon className="w-6 h-6 text-text-muted animate-spin" />
          </div>
        </div>
      );
    }

    // A note is selected but not yet loaded — show loading spinner to avoid empty state flash
    if (notesCtx?.selectedNoteId) {
      return (
        <div className="flex-1 flex flex-col bg-bg">
          {!isWindows && (
            <div
              className="h-11 shrink-0 flex items-end px-4 pb-1"
              data-tauri-drag-region
            ></div>
          )}
          <div className="flex-1 flex items-center justify-center">
            <SpinnerIcon className="w-6 h-6 text-text-muted animate-spin" />
          </div>
        </div>
      );
    }

    // Folder mode: show empty state with "New Note" button
    return (
      <div className="flex-1 flex flex-col bg-bg">
        {/* Drag region */}
        {!isWindows && (
          <div
            className="h-11 shrink-0 flex items-end px-4 pb-1"
            data-tauri-drag-region
          ></div>
        )}
        <div className="flex-1 flex items-center justify-center pb-8">
          <div className="text-center text-text-muted select-none">
            <img
              src="/alderpad-icon.png"
              alt="AlderPad"
              className="w-24 h-24 object-contain mx-auto mb-5 drop-shadow-sm"
            />
            <h1 className="text-xl font-semibold text-text tracking-[-0.015em] mb-2">
              Ready to write
            </h1>
            <p className="text-xs text-text-muted flex items-center justify-center gap-2">
              <span>
                <kbd className="font-sans text-[11px] px-1.5 py-0.5 rounded bg-bg-muted border border-border text-text">
                  {getShortcutLabel("searchNotes")}
                </kbd>{" "}
                to search
              </span>
              <span className="opacity-50">·</span>
              <span>
                <kbd className="font-sans text-[11px] px-1.5 py-0.5 rounded bg-bg-muted border border-border text-text">
                  {getShortcutLabel("openShortcuts")}
                </kbd>{" "}
                for shortcuts
              </span>
            </p>
            {(createNote || openDailyNote) && (
              <div className="mt-5 flex items-center justify-center gap-2">
                {createNote && (
                  <Button
                    onClick={createNote}
                    variant="primary"
                    size="md"
                    className="gap-2"
                  >
                    <span>New Note</span>
                    <kbd className="font-sans text-[11px] opacity-80">
                      {getShortcutLabel("newNote")}
                    </kbd>
                  </Button>
                )}
                {openDailyNote && (
                  <Button
                    onClick={() => void openDailyNote()}
                    variant="outline"
                    size="md"
                    className="gap-2"
                  >
                    <span>Today</span>
                    <kbd className="font-sans text-[11px] text-text-muted">
                      {getShortcutLabel("todayNote")}
                    </kbd>
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const currentFolderPath = currentNote.id.includes("/")
    ? currentNote.id.substring(0, currentNote.id.lastIndexOf("/"))
    : "";
  const folderBreadcrumb = currentFolderPath
    ? currentFolderPath.replace(/\//g, " / ")
    : null;
  const canMoveFolder =
    !isSpecialMode && Boolean(notesCtx) && settings?.foldersEnabled !== false;

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-bg overflow-hidden">
      {/* Minimal quiet header with breadcrumb, word count, save status, and actions */}
      <div
        className={cn(
          "group/header relative h-11 shrink-0 flex items-center justify-between px-4 border-b border-border/60",
          isMac && !isSplitPane && (focusMode || Boolean(previewMode)) && "pl-22",
        )}
        data-tauri-drag-region
      >
        {focusMode && onToggleFocusMode && (
          <Tooltip
            content={`Exit focus mode (${getShortcutLabel("focusMode")})`}
          >
            <button
              type="button"
              onClick={onToggleFocusMode}
              aria-label="Exit focus mode"
              className="titlebar-no-drag absolute right-4 top-1/2 -translate-y-1/2 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-text-muted hover:text-text bg-bg-secondary/90 hover:bg-bg-muted border border-border/70 opacity-0 group-hover/header:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
            >
              <ZenIcon className="w-3.5 h-3.5 stroke-[1.6]" />
              Exit focus
            </button>
          </Tooltip>
        )}
        <div
          inert={Boolean(focusMode)}
          aria-hidden={Boolean(focusMode) || undefined}
          className={`titlebar-no-drag flex items-center gap-2 min-w-0 transition-opacity duration-400 ${needsSidebarDelay ? "delay-200" : ""} ${focusMode ? "opacity-0 pointer-events-none" : "opacity-100"}`}
        >
          {!isSpecialMode && notesCtx && (
            <div className="flex items-center gap-0.5 shrink-0 -ml-1">
              <Tooltip
                content={`Back (${getShortcutLabel("navigateBack")})`}
              >
                <button
                  type="button"
                  disabled={!notesCtx.canGoBack}
                  onClick={() => void notesCtx.goBack()}
                  aria-label="Previous note"
                  className="w-6 h-6 rounded-md flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer disabled:opacity-30 disabled:pointer-events-none"
                >
                  <ArrowLeftIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                </button>
              </Tooltip>
              <Tooltip
                content={`Forward (${getShortcutLabel("navigateForward")})`}
              >
                <button
                  type="button"
                  disabled={!notesCtx.canGoForward}
                  onClick={() => void notesCtx.goForward()}
                  aria-label="Next note"
                  className="w-6 h-6 rounded-md flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer disabled:opacity-30 disabled:pointer-events-none"
                >
                  <ArrowRightIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                </button>
              </Tooltip>
            </div>
          )}
          <div className="flex items-center gap-1 text-xs text-text-muted min-w-0">
            {canMoveFolder ? (
              <>
                <DropdownMenu.Root
                  open={moveMenuOpen}
                  onOpenChange={setMoveMenuOpen}
                >
                  <Tooltip content="Move note to folder">
                    <DropdownMenu.Trigger asChild>
                      <button
                        type="button"
                        aria-label="Move note to folder"
                        className={cn(
                          "group/crumb inline-flex items-center gap-1 max-w-52 px-1.5 py-0.5 rounded-md text-xs text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent/50 min-w-0 shrink",
                          !(!isSpecialMode && notesCtx) && "-ml-1.5",
                        )}
                      >
                        <FolderIcon className="w-3.5 h-3.5 stroke-[1.6] shrink-0 opacity-75 group-hover/crumb:opacity-100" />
                        <span className="truncate">
                          {folderBreadcrumb ?? "Notes"}
                        </span>
                        <ChevronDownIcon className="w-3 h-3 stroke-[1.8] shrink-0 opacity-50 group-hover/crumb:opacity-90" />
                      </button>
                    </DropdownMenu.Trigger>
                  </Tooltip>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      className="min-w-52 max-w-72 max-h-72 overflow-y-auto bg-bg border border-border rounded-md shadow-lg py-1 z-50"
                      sideOffset={6}
                      align="start"
                      onCloseAutoFocus={(e) => {
                        e.preventDefault();
                      }}
                    >
                      <div className="px-3 py-1 text-[11px] font-medium text-text-muted/75 select-none">
                        Move to folder
                      </div>
                      {currentFolderPath !== "" && (
                        <>
                          <DropdownMenu.Item
                            className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                            onSelect={() => void handleMoveCurrentNote("")}
                          >
                            <FolderIcon className="w-3.75 h-3.75 stroke-[1.6] text-text-muted shrink-0" />
                            <span className="truncate">Remove from folder</span>
                          </DropdownMenu.Item>
                          {availableFolders.length > 0 && (
                            <DropdownMenu.Separator className="h-px bg-border my-1" />
                          )}
                        </>
                      )}
                      {availableFolders.map((folder) => {
                        const isCurrent = currentFolderPath === folder;
                        return (
                          <DropdownMenu.Item
                            key={folder}
                            className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center justify-between gap-2"
                            onSelect={() => void handleMoveCurrentNote(folder)}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <FolderIcon className="w-3.75 h-3.75 stroke-[1.6] text-text-muted shrink-0" />
                              <span className="truncate">
                                {folder.replace(/\//g, " / ")}
                              </span>
                            </span>
                            {isCurrent && (
                              <CheckIcon className="w-3.5 h-3.5 stroke-[2] text-accent shrink-0" />
                            )}
                          </DropdownMenu.Item>
                        );
                      })}
                      <DropdownMenu.Separator className="h-px bg-border my-1" />
                      <DropdownMenu.Item
                        className="px-3 py-1.5 text-sm text-accent cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                        onSelect={() => setNewFolderMoveDialogOpen(true)}
                      >
                        <FolderPlusIcon className="w-3.75 h-3.75 stroke-[1.6] shrink-0" />
                        <span>New folder &amp; move here…</span>
                      </DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
                <span className="opacity-35 select-none">/</span>
              </>
            ) : (
              folderBreadcrumb && (
                <>
                  <span className="truncate opacity-75">{folderBreadcrumb}</span>
                  <span className="opacity-40">/</span>
                </>
              )
            )}
            <span className="text-text/80 font-medium truncate">
              {cleanTitle(currentNote.title)}
            </span>
          </div>
          <Tooltip content={`Last edited ${formatDateTime(currentNote.modified)}`}>
            <span className="hidden sm:inline text-2xs text-text-muted/85 shrink-0 pl-1 cursor-default tabular-nums">
              {wordCount} {wordCount === 1 ? "word" : "words"}
            </span>
          </Tooltip>
        </div>
        <div
          inert={Boolean(focusMode)}
          aria-hidden={Boolean(focusMode) || undefined}
          className={`titlebar-no-drag flex items-center gap-0.5 shrink-0 transition-opacity duration-400 ${needsSidebarDelay ? "delay-200" : ""} ${focusMode ? "opacity-0 pointer-events-none" : "opacity-100"}`}
        >
          {hasExternalChanges ? (
            <Tooltip
              content={`External changes detected (${getShortcutLabel("reloadNote")} to refresh)`}
            >
              <button
                type="button"
                onClick={reloadCurrentNote}
                className="h-7 px-2 flex items-center gap-1 text-xs text-callout-warning bg-callout-warning/10 hover:bg-callout-warning/18 border border-callout-warning/25 rounded-md transition-colors font-medium cursor-pointer"
              >
                <RefreshCwIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                <span>Refresh</span>
              </button>
            </Tooltip>
          ) : isSaving ? (
            <Tooltip content="Saving…">
              <div className="h-7 px-2 flex items-center gap-1 text-2xs text-text-muted/85">
                <SpinnerIcon className="w-3.5 h-3.5 stroke-[1.6] animate-spin" />
                <span className="hidden sm:inline">Saving</span>
              </div>
            </Tooltip>
          ) : (
            <Tooltip content={`Saved · ${formatDateTime(currentNote.modified)}`}>
              <div className="h-7 px-2 flex items-center gap-1 text-2xs text-text-muted/85 cursor-default">
                <CircleCheckIcon className="w-3.5 h-3.5 stroke-[1.6] text-accent" />
                <span className="hidden sm:inline">Saved</span>
              </div>
            </Tooltip>
          )}
          <div className="w-px h-4 bg-border mx-1 shrink-0" />
          {!isSpecialMode && currentNote && pinNote && unpinNote && (
            <Tooltip content={isPinned ? "Unpin note" : "Pin note"}>
              <IconButton
                aria-label={isPinned ? "Unpin note" : "Pin note"}
                aria-pressed={isPinned}
                onClick={async () => {
                  if (!currentNote) return;
                  try {
                    if (isPinned) {
                      await unpinNote(currentNote.id);
                      toast.success("Note unpinned");
                    } else {
                      await pinNote(currentNote.id);
                      toast.success("Note pinned");
                    }
                    // Reload settings to update isPinned state
                    const updatedSettings = await notesService.getSettings();
                    setSettings(updatedSettings);
                  } catch (error) {
                    console.error("Failed to pin/unpin note:", error);
                    toast.error(
                      `Failed to ${isPinned ? "unpin" : "pin"} note: ${
                        error instanceof Error ? error.message : "Unknown error"
                      }`,
                    );
                  }
                }}
              >
                <PinIcon
                  className={cn(
                    "w-4.25 h-4.25 stroke-[1.6]",
                    isPinned && "fill-current text-accent",
                  )}
                />
              </IconButton>
            </Tooltip>
          )}
          {currentNote && (
            <Tooltip content={`Find in note (${getShortcutLabel("findInNote")})`}>
              <IconButton
                aria-label="Find in note"
                onClick={openEditorSearch}
              >
                <SearchIcon className="w-4.25 h-4.25 stroke-[1.6]" />
              </IconButton>
            </Tooltip>
          )}
          {currentNote && !isSplitPane && !splitOpen && (
            <Tooltip
              content={
                sourceMode
                  ? "Outline unavailable in source mode"
                  : tocOpen
                    ? "Hide outline"
                    : "Show outline"
              }
            >
              <span className="hidden lg:inline-flex">
                <IconButton
                  aria-label={tocOpen ? "Hide outline" : "Show outline"}
                  aria-pressed={!sourceMode && tocOpen}
                  disabled={sourceMode}
                  onClick={toggleToc}
                  className={cn(
                    !sourceMode && tocOpen && "bg-bg-muted text-accent",
                  )}
                >
                  <ListIcon className="w-4.25 h-4.25 stroke-[1.6]" />
                </IconButton>
              </span>
            </Tooltip>
          )}
          {!isSpecialMode && currentNote && onToggleSplit && (
            <Tooltip content={splitOpen ? "Close split view" : "Open split view"}>
              <IconButton
                aria-label={splitOpen ? "Close split view" : "Open split view"}
                aria-pressed={Boolean(splitOpen)}
                onClick={onToggleSplit}
                className={cn(splitOpen && "bg-bg-muted text-accent")}
              >
                <ColumnsIcon className="w-4.25 h-4.25 stroke-[1.6]" />
              </IconButton>
            </Tooltip>
          )}
          {!isSpecialMode && currentNote && onToggleFocusMode && (
            <Tooltip content={`Focus mode (${getShortcutLabel("focusMode")})`}>
              <IconButton
                aria-label="Enter focus mode"
                aria-pressed={Boolean(focusMode)}
                onClick={onToggleFocusMode}
                className={cn(focusMode && "bg-bg-muted text-accent")}
              >
                <ZenIcon className="w-4.25 h-4.25 stroke-[1.6]" />
              </IconButton>
            </Tooltip>
          )}
          {currentNote && (
            <Tooltip
              content={
                sourceMode
                  ? `View Formatted (${getShortcutLabel("toggleSourceMode")})`
                  : `View Markdown Source (${getShortcutLabel("toggleSourceMode")})`
              }
            >
              <IconButton
                aria-label={
                  sourceMode ? "View formatted note" : "View Markdown source"
                }
                aria-pressed={sourceMode}
                onClick={toggleSourceMode}
                className={cn(sourceMode && "bg-bg-muted text-accent")}
              >
                {sourceMode ? (
                  <MarkdownOffIcon className="w-4.25 h-4.25 stroke-[1.6]" />
                ) : (
                  <MarkdownIcon className="w-4.25 h-4.25 stroke-[1.6]" />
                )}
              </IconButton>
            </Tooltip>
          )}
          <DropdownMenu.Root open={copyMenuOpen} onOpenChange={setCopyMenuOpen}>
            <Tooltip
              content={`Copy & Export (${getShortcutLabel("copyExport")})`}
            >
              <DropdownMenu.Trigger asChild>
                <IconButton aria-label="Copy and export">
                  <ShareIcon className="w-4.25 h-4.25 stroke-[1.6]" />
                </IconButton>
              </DropdownMenu.Trigger>
            </Tooltip>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="min-w-44 bg-bg border border-border rounded-md shadow-lg py-1 z-50"
                sideOffset={5}
                align="end"
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.stopPropagation();
                  }
                }}
              >
                <DropdownMenu.Item
                  className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                  onSelect={handleCopyRichText}
                >
                  <CopyIcon className="w-4 h-4 stroke-[1.6]" />
                  Copy as Rich Text
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                  onSelect={handleCopyMarkdown}
                >
                  <CopyIcon className="w-4 h-4 stroke-[1.6]" />
                  Copy Markdown
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                  onSelect={handleCopyPlainText}
                >
                  <CopyIcon className="w-4 h-4 stroke-[1.6]" />
                  Copy Plain Text
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                  onSelect={handleCopyHtml}
                >
                  <CopyIcon className="w-4 h-4 stroke-[1.6]" />
                  Copy HTML
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="h-px bg-border my-1" />
                <DropdownMenu.Item
                  className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                  onSelect={handleDownloadPdf}
                >
                  <DownloadIcon className="w-4 h-4 stroke-[1.6]" />
                  Print / Save as PDF
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                  onSelect={handleDownloadHtml}
                >
                  <DownloadIcon className="w-4 h-4 stroke-[1.6]" />
                  Export HTML
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="px-3 py-1.5 text-sm text-text cursor-pointer outline-none hover:bg-bg-muted focus:bg-bg-muted flex items-center gap-2"
                  onSelect={handleDownloadMarkdown}
                >
                  <DownloadIcon className="w-4 h-4 stroke-[1.6]" />
                  Export Markdown
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          {isSplitPane && onCloseSplit && (
            <Tooltip content="Close split view">
              <IconButton onClick={onCloseSplit} aria-label="Close split view">
                <XIcon className="w-4.25 h-4.25 stroke-[1.7]" />
              </IconButton>
            </Tooltip>
          )}
          {onSaveToFolder && (
            <Tooltip content="Save in Folder">
              <IconButton
                onClick={onSaveToFolder}
                aria-label="Save in Folder"
                disabled={saveToFolderDisabled}
              >
                {saveToFolderDisabled ? (
                  <SpinnerIcon className="w-4.25 h-4.25 animate-spin" />
                ) : (
                  <FolderPlusIcon className="w-4.25 h-4.25 stroke-[1.6]" />
                )}
              </IconButton>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Quiet banner when editing a reusable template */}
      {templateMode && (
        <div className="alderpad-template-banner shrink-0 bg-accent/10 border-b border-accent/20 px-4 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/15 text-accent shrink-0">
              Template
            </span>
            <input
              type="text"
              value={templateNameDraft}
              onChange={(e) => setTemplateNameDraft(e.target.value)}
              onBlur={async () => {
                if (skipTemplateBlurRef.current) {
                  skipTemplateBlurRef.current = false;
                  return;
                }
                const trimmed = templateNameDraft.trim();
                if (trimmed && trimmed !== templateMode.name) {
                  try {
                    await flushPendingSave();
                    await templateMode.rename(trimmed);
                  } catch {
                    setTemplateNameDraft(templateMode.name);
                  }
                } else {
                  setTemplateNameDraft(templateMode.name);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  (e.target as HTMLInputElement).blur();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  skipTemplateBlurRef.current = true;
                  setTemplateNameDraft(templateMode.name);
                  (e.target as HTMLInputElement).blur();
                }
              }}
              aria-label="Template name"
              className="bg-transparent text-sm font-medium text-text border border-transparent hover:border-border focus:border-accent/60 focus:bg-bg rounded px-1.5 py-0.5 outline-none min-w-32 max-w-60 truncate"
            />
            <span className="hidden md:inline text-xs text-text-muted/80 truncate">
              Use <code className="px-1 py-0.5 rounded bg-bg-muted text-text/80">{"{{date}}"}</code> or{" "}
              <code className="px-1 py-0.5 rounded bg-bg-muted text-text/80">{"{{time}}"}</code> for auto-filled dates
            </span>
          </div>
          <Button
            size="sm"
            variant="primary"
            onClick={async () => {
              await flushPendingSave();
              templateMode.onDone();
            }}
            className="shrink-0"
          >
            Done
          </Button>
        </div>
      )}

      {/* Editor content area + optional right-side Table of Contents */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div data-editor-content-area className="flex-1 relative overflow-hidden">
          {!focusMode && !sourceMode && (
            <EditorWidthHandles containerRef={scrollContainerRef} />
          )}
          {searchOpen && (
            <div className="absolute top-2 right-3 z-30 animate-in fade-in-0 slide-in-from-top-2 duration-150 pointer-events-auto">
              <SearchToolbar
                inputRef={searchInputRef}
                query={searchQuery}
                onChange={handleSearchChange}
                onNext={goToNextMatch}
                onPrevious={goToPreviousMatch}
                onClose={() => {
                  setSearchOpen(false);
                  setSearchQuery("");
                  setReplaceQuery("");
                  setIsReplaceOpen(false);
                  setSearchMatches([]);
                  setCurrentMatchIndex(0);
                  // Clear decorations and refocus active editor
                  if (sourceMode) {
                    sourceTextareaRef.current?.focus();
                  } else if (editor) {
                    updateSearchDecorations([], 0, editor);
                    editor.commands.focus();
                  }
                }}
                currentMatch={
                  searchMatches.length === 0 ? 0 : currentMatchIndex + 1
                }
                totalMatches={searchMatches.length}
                replaceQuery={replaceQuery}
                onReplaceChange={setReplaceQuery}
                onReplace={() => replaceCurrent(replaceQuery)}
                onReplaceAll={() => replaceAll(replaceQuery)}
                isReplaceOpen={isReplaceOpen}
                onToggleReplace={() => setIsReplaceOpen(!isReplaceOpen)}
              />
            </div>
          )}
          <div
            data-editor-scroll
            ref={scrollContainerRef}
            className="absolute inset-0 overflow-y-auto overflow-x-hidden"
            dir={textDirection}
          >
            {sourceMode ? (
              /* Markdown source textarea */
              <div className="h-full">
                <textarea
                  ref={sourceTextareaRef}
                  data-source-editor=""
                  value={sourceContent}
                  onChange={(e) => handleSourceChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Tab") {
                      e.preventDefault();
                      e.stopPropagation();
                      const el = e.currentTarget;
                      const start = el.selectionStart;
                      const end = el.selectionEnd;
                      if (e.shiftKey) {
                        const lineStart = sourceContent.lastIndexOf("\n", start - 1) + 1;
                        const prefix = sourceContent.slice(lineStart, lineStart + 2);
                        const remove = prefix === "  "
                          ? 2
                          : prefix.startsWith(" ") || prefix.startsWith("\t")
                            ? 1
                            : 0;
                        if (remove > 0) {
                          const next =
                            sourceContent.slice(0, lineStart) +
                            sourceContent.slice(lineStart + remove);
                          handleSourceChange(next);
                          requestAnimationFrame(() => {
                            el.setSelectionRange(
                              Math.max(lineStart, start - remove),
                              Math.max(lineStart, end - remove),
                            );
                          });
                        }
                      } else {
                        const next =
                          sourceContent.slice(0, start) +
                          "  " +
                          sourceContent.slice(end);
                        handleSourceChange(next);
                        requestAnimationFrame(() => {
                          el.setSelectionRange(start + 2, start + 2);
                        });
                      }
                    }
                  }}
                  wrap="soft"
                  dir={textDirection}
                  className="w-full h-full bg-transparent text-text focus:outline-none resize-none px-6 pt-8 pb-24 mx-auto block"
                  style={{
                    maxWidth: "var(--editor-max-width, 48rem)",
                    fontFamily:
                      "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Monaco, 'Courier New', monospace",
                    fontSize: "0.875em",
                    lineHeight: "var(--editor-line-height)",
                    tabSize: 2,
                  }}
                  spellCheck={false}
                />
              </div>
            ) : (
              <div className="relative min-h-full">
                <BubbleMenuBar editor={editor} onAddLink={handleAddLink} />
                <TableControls
                  editor={editor}
                  scrollContainerRef={scrollContainerRef}
                />
                <div
                  onContextMenu={async (e) => {
                  if (!editor) return;

                  // Get the position at the click coordinates
                  const clickPos = editor.view.posAtCoords({
                    left: e.clientX,
                    top: e.clientY,
                  });

                  if (!clickPos) return;

                  // Set the selection to the clicked position
                  editor.chain().focus().setTextSelection(clickPos.pos).run();

                  // Check if we're in a table after updating selection
                  if (!editor.isActive("table")) return;

                  e.preventDefault();

                  try {
                    // Work with the updated selection
                    const { state } = editor;
                    const { selection } = state;
                    const { $anchor } = selection;

                    // Find the table cell/header node
                    let cellDepth = $anchor.depth;
                    while (
                      cellDepth > 0 &&
                      state.doc.resolve($anchor.pos).node(cellDepth).type
                        .name !== "tableCell" &&
                      state.doc.resolve($anchor.pos).node(cellDepth).type
                        .name !== "tableHeader"
                    ) {
                      cellDepth--;
                    }

                    // Guard: if we didn't find a table cell, bail out
                    if (cellDepth <= 0) return;

                    const resolvedNode = state.doc
                      .resolve($anchor.pos)
                      .node(cellDepth);
                    if (
                      resolvedNode.type.name !== "tableCell" &&
                      resolvedNode.type.name !== "tableHeader"
                    ) {
                      return;
                    }

                    // Get the cell position
                    const cellPos = $anchor.before(cellDepth);

                    // Check if we're in the first column (index 0 in parent row)
                    const rowNode = state.doc
                      .resolve(cellPos)
                      .node(cellDepth - 1);
                    let cellIndex = 0;
                    rowNode.forEach((_node, offset) => {
                      if (
                        offset <
                        cellPos - $anchor.before(cellDepth - 1) - 1
                      ) {
                        cellIndex++;
                      }
                    });
                    const isFirstColumn = cellIndex === 0;

                    // Check if we're in the first row (index 0 in parent table)
                    const tableNode = state.doc
                      .resolve(cellPos)
                      .node(cellDepth - 2);
                    let rowIndex = 0;
                    tableNode.forEach((_node, offset) => {
                      if (
                        offset <
                        $anchor.before(cellDepth - 1) -
                          $anchor.before(cellDepth - 2) -
                          1
                      ) {
                        rowIndex++;
                      }
                    });
                    const isFirstRow = rowIndex === 0;

                    const menuItems = [];

                    // Only show "Add Column Before" if not in first column
                    if (!isFirstColumn) {
                      menuItems.push(
                        await MenuItem.new({
                          text: "Add Column Before",
                          action: () =>
                            editor.chain().focus().addColumnBefore().run(),
                        }),
                      );
                    }
                    menuItems.push(
                      await MenuItem.new({
                        text: "Add Column After",
                        action: () =>
                          editor.chain().focus().addColumnAfter().run(),
                      }),
                    );
                    menuItems.push(
                      await MenuItem.new({
                        text: "Delete Column",
                        action: () =>
                          editor.chain().focus().deleteColumn().run(),
                      }),
                    );
                    menuItems.push(
                      await PredefinedMenuItem.new({ item: "Separator" }),
                    );

                    // Only show "Add Row Above" if not in first row
                    if (!isFirstRow) {
                      menuItems.push(
                        await MenuItem.new({
                          text: "Add Row Above",
                          action: () =>
                            editor.chain().focus().addRowBefore().run(),
                        }),
                      );
                    }
                    menuItems.push(
                      await MenuItem.new({
                        text: "Add Row Below",
                        action: () =>
                          editor.chain().focus().addRowAfter().run(),
                      }),
                    );
                    menuItems.push(
                      await MenuItem.new({
                        text: "Delete Row",
                        action: () => editor.chain().focus().deleteRow().run(),
                      }),
                    );
                    menuItems.push(
                      await PredefinedMenuItem.new({ item: "Separator" }),
                    );
                    menuItems.push(
                      await MenuItem.new({
                        text: "Delete Table",
                        action: () =>
                          editor.chain().focus().deleteTable().run(),
                      }),
                    );

                    const menu = await Menu.new({ items: menuItems });

                    await menu.popup();
                  } catch (err) {
                    console.error("Table context menu error:", err);
                  }
                }}
              >
                <EditorContent editor={editor} className="text-text" />
              </div>
              {!isSpecialMode && notesCtx && (
                <BacklinksPanel
                  noteId={currentNote.id}
                  noteTitle={currentNote.title}
                  notesVersion={
                    (notes?.reduce(
                      (acc, n) => (n.id === currentNote.id ? acc : acc + n.modified),
                      0,
                    ) ?? 0) +
                    (notes?.length ?? 0) +
                    reloadVersion
                  }
                  onSelectNote={notesCtx.selectNote}
                />
              )}
            </div>
            )}
          </div>
        </div>
        {tocOpen && !focusMode && !sourceMode && !isSplitPane && !splitOpen && (
          <TableOfContents
            editor={editor}
            scrollContainerRef={scrollContainerRef}
          />
        )}
      </div>

      {/* Create new folder and move current note dialog */}
      <FolderNameDialog
        open={newFolderMoveDialogOpen}
        onOpenChange={setNewFolderMoveDialogOpen}
        onConfirm={handleCreateFolderAndMove}
        title="New Folder & Move Note"
        description="Create a folder and move the current note into it"
        confirmLabel="Create & Move"
      />
    </div>
  );
}
