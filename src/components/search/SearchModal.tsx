import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { useNotes } from "../../context/NotesContext";
import * as notesService from "../../services/notes";
import type { SearchResult } from "../../services/notes";
import { cleanTitle, cn } from "../../lib/utils";
import { mod, isMac } from "../../lib/platform";
import {
  SearchIcon,
  XIcon,
  NoteIcon,
  FolderIcon,
  AddNoteIcon,
  ExternalLinkIcon,
  HashIcon,
} from "../icons";

interface SearchModalProps {
  open: boolean;
  onClose: () => void;
  initialTag?: string | null;
}

interface DisplayItem {
  id: string;
  title: string;
  preview: string;
  modified: number;
  folder: string | null;
}

function formatRelativeDate(timestamp: number): string {
  if (!timestamp) return "";
  const date = new Date(timestamp * 1000);
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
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
    return `${daysAgo}d ago`;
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

function getFolderPath(noteId: string): string | null {
  const idx = noteId.lastIndexOf("/");
  return idx > 0 ? noteId.slice(0, idx) : null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightMatches(text: string, query: string): ReactNode {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (terms.length === 0 || !text) return text;

  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(pattern);
  if (parts.length === 1) return text;

  return parts.map((part, i) => {
    const isMatch = terms.some(
      (t) => part.toLowerCase() === t.toLowerCase(),
    );
    return isMatch ? (
      <mark
        key={i}
        className="bg-amber-200/70 dark:bg-amber-400/25 text-text rounded-[3px] px-0.5 font-medium"
      >
        {part}
      </mark>
    ) : (
      <span key={i}>{part}</span>
    );
  });
}

export function SearchModal({ open, onClose, initialTag = null }: SearchModalProps) {
  const { notes, selectedNoteId, selectNote, createNoteWithContent } =
    useNotes();
  const [query, setQuery] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searchError, setSearchError] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef(0);

  const trimmedQuery = query.trim();

  // Compute all unique tags across the workspace sorted by frequency desc, then name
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

  const noteTagsById = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const n of notes) {
      if (n.tags && n.tags.length > 0) {
        map.set(n.id, new Set(n.tags));
      }
    }
    return map;
  }, [notes]);

  // Reset and focus input every time modal opens
  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveTag(initialTag ? initialTag.toLowerCase() : null);
      setResults(null);
      setSearchError(false);
      setIsSearching(false);
      setSelectedIndex(0);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [open, initialTag]);

  // Close on Escape from anywhere inside the modal (even when focus leaves the input)
  useEffect(() => {
    if (!open) return;
    const handleWindowKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleWindowKeyDown, true);
    return () =>
      window.removeEventListener("keydown", handleWindowKeyDown, true);
  }, [open, onClose]);

  // Run fast debounced search against Rust in-memory index
  useEffect(() => {
    if (!open) return;
    const reqId = ++requestIdRef.current;

    if (!trimmedQuery) {
      setResults(null);
      setSearchError(false);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    setResults(null);
    setSearchError(false);
    const timer = window.setTimeout(async () => {
      try {
        const hits = await notesService.searchNotes(
          trimmedQuery,
          activeTag ?? undefined,
        );
        if (requestIdRef.current === reqId) {
          setResults(hits);
          setSearchError(false);
          setIsSearching(false);
        }
      } catch (err) {
        console.error("Search failed:", err);
        if (requestIdRef.current === reqId) {
          setResults([]);
          setSearchError(true);
          setIsSearching(false);
        }
      }
    }, 60);

    return () => window.clearTimeout(timer);
  }, [open, trimmedQuery, activeTag]);

  // Build display list: recent notes when empty, search hits when querying, filtered by activeTag
  const items = useMemo<DisplayItem[]>(() => {
    const matchesTag = (id: string) =>
      !activeTag || Boolean(noteTagsById.get(id)?.has(activeTag));

    if (!trimmedQuery) {
      const sorted = [...notes]
        .filter((n) => matchesTag(n.id))
        .sort((a, b) => b.modified - a.modified);
      return (activeTag ? sorted : sorted.slice(0, 12)).map((n) => ({
        id: n.id,
        title: cleanTitle(n.title),
        preview: n.preview,
        modified: n.modified,
        folder: getFolderPath(n.id),
      }));
    }

    return (results ?? [])
      .filter((r) => matchesTag(r.id))
      .map((r) => ({
        id: r.id,
        title: cleanTitle(r.title),
        preview: r.preview,
        modified: r.modified,
        folder: getFolderPath(r.id),
      }));
  }, [trimmedQuery, notes, results, activeTag, noteTagsById]);

  // Reset highlighted index when list changes and clamp when items shrink
  useEffect(() => {
    setSelectedIndex(0);
  }, [trimmedQuery, results, activeTag]);

  useEffect(() => {
    setSelectedIndex((prev) =>
      items.length === 0 ? 0 : Math.min(prev, items.length - 1),
    );
  }, [items.length]);

  // Keep selected item scrolled into view
  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const active = container.querySelector<HTMLElement>(
      `[data-search-index="${selectedIndex}"]`,
    );
    active?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const handleOpenNote = useCallback(
    async (noteId: string, inNewWindow = false) => {
      if (inNewWindow) {
        try {
          await invoke("open_note_in_new_window", { id: noteId });
          onClose();
        } catch (err) {
          console.error("Failed to open note in new window:", err);
          toast.error("Failed to open note in new window");
        }
        return;
      }
      await selectNote(noteId);
      onClose();
    },
    [selectNote, onClose],
  );

  const handleCreateFromQuery = useCallback(async () => {
    const title = trimmedQuery;
    if (!title) return;
    const body = activeTag ? `# ${title}\n\n#${activeTag}\n` : `# ${title}\n\n`;
    await createNoteWithContent(body);
    onClose();
  }, [trimmedQuery, activeTag, createNoteWithContent, onClose]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (items.length > 0) {
          setSelectedIndex((prev) => (prev + 1) % items.length);
        }
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (items.length > 0) {
          setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
        }
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        const item = items[selectedIndex];
        if (item) {
          void handleOpenNote(item.id, e.metaKey || e.ctrlKey);
        } else if (trimmedQuery && !isSearching && !searchError) {
          void handleCreateFromQuery();
        }
      }
    },
    [
      items,
      selectedIndex,
      trimmedQuery,
      isSearching,
      searchError,
      onClose,
      handleOpenNote,
      handleCreateFromQuery,
    ],
  );

  if (!open) return null;

  const openInNewWindowHint = `${mod}${isMac ? "" : "+"}↵`;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/45 dark:bg-black/65 backdrop-blur-xs z-40 animate-fade-in"
        onClick={onClose}
      />

      {/* Centered floating modal */}
      <div
        className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 pointer-events-none"
        role="dialog"
        aria-modal="true"
        aria-label="Search notes"
      >
        <div
          onKeyDown={handleKeyDown}
          className="w-full max-w-2xl max-h-[70vh] bg-bg rounded-xl shadow-2xl border border-border overflow-hidden flex flex-col animate-slide-down pointer-events-auto"
        >
          {/* Search input bar */}
          <div className="flex items-center gap-2 px-4 h-12.5 border-b border-border shrink-0">
            <SearchIcon className="w-4.5 h-4.5 stroke-[1.7] text-text-muted shrink-0" />
            {activeTag && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent/15 text-accent text-xs font-medium shrink-0">
                <HashIcon className="w-3 h-3 stroke-[2]" />
                {activeTag}
                <button
                  type="button"
                  onClick={() => {
                    setActiveTag(null);
                    inputRef.current?.focus();
                  }}
                  aria-label={`Remove #${activeTag} filter`}
                  className="ml-0.5 rounded hover:bg-accent/20 p-0.25 cursor-pointer"
                >
                  <XIcon className="w-3 h-3 stroke-[2]" />
                </button>
              </span>
            )}
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Backspace" && !query && activeTag) {
                  e.preventDefault();
                  setActiveTag(null);
                  return;
                }
              }}
              placeholder={
                activeTag
                  ? `Search within #${activeTag}…`
                  : "Search notes by title, folder, or content…"
              }
              aria-label="Search notes"
              className="flex-1 min-w-0 bg-transparent text-[15px] text-text placeholder:text-text-muted/60 outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                title="Clear search"
                className="p-1 rounded-md text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer shrink-0"
              >
                <XIcon className="w-4 h-4 stroke-[1.7]" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] px-1.5 py-0.5 rounded bg-bg-muted text-text-muted hover:text-text transition-colors cursor-pointer shrink-0"
            >
              Esc
            </button>
          </div>

          {/* Quick tag filter bar */}
          {allTags.length > 0 && (
            <div className="flex items-center gap-1.5 px-4 py-2 border-b border-border/70 bg-bg-secondary/35 overflow-x-auto shrink-0 select-none">
              <HashIcon className="w-3.5 h-3.5 stroke-[1.8] text-text-muted/60 shrink-0 mr-0.5" />
              {allTags.map(({ tag, count }) => {
                const isSelected = activeTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      setActiveTag(isSelected ? null : tag);
                      inputRef.current?.focus();
                    }}
                    className={cn(
                      "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium shrink-0 transition-colors cursor-pointer",
                      isSelected
                        ? "bg-accent text-text-inverse"
                        : "bg-bg-muted/80 text-text-muted hover:text-text hover:bg-bg-muted",
                    )}
                  >
                    <span>#{tag}</span>
                    <span
                      className={cn(
                        "text-[10px] tabular-nums",
                        isSelected ? "opacity-80" : "opacity-60",
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Results list */}
          <div
            ref={listRef}
            className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5"
          >
            <div className="px-2.5 pt-1 pb-1.5 flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-text-muted/70 select-none">
              <span>
                {!trimmedQuery
                  ? activeTag
                    ? `${items.length} ${items.length === 1 ? "note" : "notes"} tagged #${activeTag}`
                    : "Recent notes"
                  : isSearching
                    ? "Searching…"
                    : searchError
                      ? "Search error"
                      : `${items.length} ${items.length === 1 ? "result" : "results"}`}
              </span>
            </div>

            {items.length > 0 ? (
              items.map((item, idx) => {
                const isActive = idx === selectedIndex;
                const isCurrent = item.id === selectedNoteId;
                return (
                  <div
                    key={item.id}
                    data-search-index={idx}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => void handleOpenNote(item.id, false)}
                    className={cn(
                      "group/item flex items-start gap-2.5 px-2.5 py-2 rounded-lg cursor-pointer transition-colors",
                      isActive ? "bg-bg-muted" : "hover:bg-bg-muted/60",
                    )}
                  >
                    <NoteIcon
                      className={cn(
                        "w-4 h-4 stroke-[1.6] mt-0.5 shrink-0",
                        isCurrent || isActive
                          ? "text-accent"
                          : "text-text-muted/75",
                      )}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13.5px] font-medium text-text truncate">
                          {highlightMatches(item.title, trimmedQuery)}
                        </span>
                        {item.folder && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-text-muted/80 bg-bg-secondary px-1.5 py-0.5 rounded shrink-0 max-w-40 truncate">
                            <FolderIcon className="w-3 h-3 stroke-[1.6] shrink-0 opacity-75" />
                            <span className="truncate">
                              {highlightMatches(item.folder, trimmedQuery)}
                            </span>
                          </span>
                        )}
                      </div>
                      {item.preview && (
                        <p className="text-xs text-text-muted/80 truncate mt-0.5">
                          {highlightMatches(item.preview, trimmedQuery)}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleOpenNote(item.id, true);
                        }}
                        title={`Open in new window (${openInNewWindowHint})`}
                        aria-label="Open in new window"
                        className="p-1 rounded text-text-muted/60 hover:text-text hover:bg-bg-emphasis opacity-0 group-hover/item:opacity-100 transition-opacity cursor-pointer"
                      >
                        <ExternalLinkIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                      </button>
                      <span className="text-[11px] text-text-muted/65 tabular-nums">
                        {formatRelativeDate(item.modified)}
                      </span>
                    </div>
                  </div>
                );
              })
            ) : trimmedQuery && !isSearching && searchError ? (
              <div className="py-10 px-4 text-center">
                <p className="text-sm text-danger mb-1">
                  Search couldn&apos;t complete
                </p>
                <p className="text-xs text-text-muted">
                  Try simplifying your query or reopening your notes folder.
                </p>
              </div>
            ) : trimmedQuery && !isSearching ? (
              <div className="py-10 px-4 text-center">
                <p className="text-sm text-text-muted mb-3">
                  No notes matching{" "}
                  <span className="text-text font-medium">
                    "{trimmedQuery}"
                  </span>
                  {activeTag ? (
                    <>
                      {" "}
                      in <span className="text-accent font-medium">#{activeTag}</span>
                    </>
                  ) : null}
                </p>
                <button
                  type="button"
                  onClick={() => void handleCreateFromQuery()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-bg-muted hover:bg-bg-emphasis text-text transition-colors cursor-pointer"
                >
                  <AddNoteIcon className="w-3.5 h-3.5 stroke-[1.7] text-accent" />
                  Create note "{trimmedQuery}"
                </button>
              </div>
            ) : !trimmedQuery ? (
              <div className="py-10 px-4 text-center text-sm text-text-muted">
                {activeTag ? `No notes tagged #${activeTag}` : "No notes yet"}
              </div>
            ) : null}
          </div>

          {/* Subtle keyboard hint footer */}
          <div className="px-4 py-2 border-t border-border/70 bg-bg-secondary/50 flex items-center justify-between text-[11px] text-text-muted/75 shrink-0 select-none">
            <div className="flex items-center gap-3">
              <span>
                <kbd className="font-sans px-1 py-0.5 rounded bg-bg-muted text-text/80">
                  ↑↓
                </kbd>{" "}
                navigate
              </span>
              <span>
                <kbd className="font-sans px-1 py-0.5 rounded bg-bg-muted text-text/80">
                  ↵
                </kbd>{" "}
                open
              </span>
              <span>
                <kbd className="font-sans px-1 py-0.5 rounded bg-bg-muted text-text/80">
                  {openInNewWindowHint}
                </kbd>{" "}
                new window
              </span>
            </div>
            <span>Full-text search</span>
          </div>
        </div>
      </div>
    </>
  );
}
