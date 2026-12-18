import { useEffect, useState, useCallback, useRef } from "react";
import type { Editor as TiptapEditor } from "@tiptap/react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import {
  BoldIcon,
  ItalicIcon,
  StrikethroughIcon,
  InlineCodeIcon,
  LinkIcon,
  LinkOffIcon,
  CopyIcon,
  CheckIcon,
  ChevronDownIcon,
} from "../icons";
import { cn, getErrorMessage, slugifyHeading } from "../../lib/utils";

interface BubbleMenuBarProps {
  editor: TiptapEditor | null;
  onAddLink: () => void;
}

interface MenuPos {
  top: number;
  left: number;
  openUpward?: boolean;
}

interface LinkPopoverState {
  href: string;
  top: number;
  left: number;
}

const MENU_HEIGHT = 40;
const MENU_GAP = 8;
const HEADER_SAFE_TOP = 54;
const DEFAULT_MENU_WIDTH = 340;
const LINK_POPOVER_WIDTH = 340;

function normalizeOpenableUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  const normalized = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(normalized);
    if (["http:", "https:", "mailto:"].includes(parsed.protocol)) {
      return normalized;
    }
    return null;
  } catch {
    return null;
  }
}

export function BubbleMenuBar({ editor, onAddLink }: BubbleMenuBarProps) {
  const [pos, setPos] = useState<MenuPos | null>(null);
  const [linkPopover, setLinkPopover] = useState<LinkPopoverState | null>(null);
  const [blockPickerOpen, setBlockPickerOpen] = useState(false);
  const suppressedRangeRef = useRef<{ from: number; to: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    if (!editor || !editor.isFocused) {
      setPos(null);
      setLinkPopover(null);
      setBlockPickerOpen(false);
      return;
    }

    const { selection } = editor.state;
    const { from, to, empty } = selection;

    if (
      editor.isActive("codeBlock") ||
      editor.isActive("frontmatter") ||
      editor.isActive("image")
    ) {
      suppressedRangeRef.current = null;
      setPos(null);
      setLinkPopover(null);
      setBlockPickerOpen(false);
      return;
    }

    // Collapsed cursor inside an existing link -> show compact Link Popover
    if (empty) {
      suppressedRangeRef.current = null;
      setPos(null);
      setBlockPickerOpen(false);

      const href = editor.getAttributes("link").href as string | undefined;
      if (href && editor.isActive("link")) {
        try {
          const coords = editor.view.coordsAtPos(from);
          const halfW = LINK_POPOVER_WIDTH / 2 + 12;
          const clampedLeft = Math.max(
            halfW,
            Math.min(window.innerWidth - halfW, coords.left),
          );
          const belowTop = coords.bottom + 8;
          const top =
            belowTop + 40 < window.innerHeight - 12
              ? belowTop
              : Math.max(HEADER_SAFE_TOP, coords.top - 44);
          setLinkPopover({ href, top, left: clampedLeft });
        } catch {
          setLinkPopover(null);
        }
      } else {
        setLinkPopover(null);
      }
      return;
    }

    setLinkPopover(null);

    // Do not show the floating toolbar for programmatic auto-selections (e.g. "Untitled" on new note)
    const suppressed = suppressedRangeRef.current;
    if (suppressed && suppressed.from === from && suppressed.to === to) {
      setPos(null);
      setBlockPickerOpen(false);
      return;
    }
    suppressedRangeRef.current = null;

    const selectedText = editor.state.doc.textBetween(from, to, "").trim();
    if (!selectedText) {
      setPos(null);
      setBlockPickerOpen(false);
      return;
    }

    try {
      const startCoords = editor.view.coordsAtPos(from);
      const endCoords = editor.view.coordsAtPos(to);
      const centerX = (startCoords.left + endCoords.right) / 2;
      const topY = Math.min(startCoords.top, endCoords.top);
      const bottomY = Math.max(startCoords.bottom, endCoords.bottom);

      // Keep horizontally within viewport bounds using actual rendered menu width
      const menuWidth = menuRef.current?.offsetWidth || DEFAULT_MENU_WIDTH;
      const halfW = menuWidth / 2 + 12;
      const clampedLeft = Math.max(
        halfW,
        Math.min(window.innerWidth - halfW, centerX),
      );

      // Prefer placing above the selection; if too close to the top header, flip cleanly below
      // so the toolbar never overlaps the selected text
      const aboveTop = topY - MENU_HEIGHT - MENU_GAP;
      const top =
        aboveTop >= HEADER_SAFE_TOP
          ? aboveTop
          : Math.min(window.innerHeight - MENU_HEIGHT - 12, bottomY + MENU_GAP);
      const openUpward = top > window.innerHeight - 280;

      setPos({ top, left: clampedLeft, openUpward });
    } catch {
      setPos(null);
      setBlockPickerOpen(false);
    }
  }, [editor]);

  useEffect(() => {
    if (!editor) return;

    const handleWindowEvent = () => updatePosition();
    const handleEditorEvent = ({
      transaction,
    }: {
      transaction?: { getMeta: (key: string) => unknown };
    }) => {
      if (transaction?.getMeta("suppressBubbleMenu")) {
        const { from, to } = editor.state.selection;
        suppressedRangeRef.current = { from, to };
        setPos(null);
        setLinkPopover(null);
        setBlockPickerOpen(false);
        return;
      }
      updatePosition();
    };
    let blurTimer: number | null = null;
    const handleBlur = () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      // Small delay so button clicks on the bubble menu register before hiding
      blurTimer = window.setTimeout(() => {
        blurTimer = null;
        if (!editor.isFocused) {
          setPos(null);
          setLinkPopover(null);
          setBlockPickerOpen(false);
        }
      }, 150);
    };

    editor.on("selectionUpdate", handleEditorEvent);
    editor.on("transaction", handleEditorEvent);
    editor.on("blur", handleBlur);
    window.addEventListener("scroll", handleWindowEvent, true);
    window.addEventListener("resize", handleWindowEvent);

    return () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      editor.off("selectionUpdate", handleEditorEvent);
      editor.off("transaction", handleEditorEvent);
      editor.off("blur", handleBlur);
      window.removeEventListener("scroll", handleWindowEvent, true);
      window.removeEventListener("resize", handleWindowEvent);
    };
  }, [editor, updatePosition]);

  // Dismiss open block picker or link popover on Escape without blurring editor
  useEffect(() => {
    if (!blockPickerOpen && !linkPopover) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setBlockPickerOpen(false);
        setLinkPopover(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [blockPickerOpen, linkPopover]);

  if (!editor) return null;

  // Compact Link Popover when cursor is on an existing link
  if (linkPopover) {
    const handleOpenLink = () => {
      if (linkPopover.href.startsWith("#")) {
        const targetSlug = decodeURIComponent(
          linkPopover.href.slice(1),
        ).toLowerCase();
        if (targetSlug) {
          const headings = editor.view.dom.querySelectorAll(
            "h1, h2, h3, h4, h5, h6",
          );
          for (const h of headings) {
            if (slugifyHeading(h.textContent ?? "") === targetSlug) {
              h.scrollIntoView({ behavior: "smooth", block: "start" });
              setLinkPopover(null);
              return;
            }
          }
        }
        return;
      }
      if (linkPopover.href.startsWith("assets/")) {
        invoke("open_asset_file", { relativePath: linkPopover.href }).catch(
          (err) => {
            console.error("Failed to open attached file:", err);
            toast.error(getErrorMessage(err, "Failed to open attached file"));
          },
        );
        return;
      }
      const safeUrl = normalizeOpenableUrl(linkPopover.href);
      if (!safeUrl) {
        toast.error("Cannot open links with this URL scheme");
        return;
      }
      invoke("open_url_safe", { url: safeUrl }).catch((err) => {
        console.error("Failed to open link:", err);
        toast.error(getErrorMessage(err, "Failed to open link"));
      });
    };

    const handleCopyLink = async () => {
      try {
        await invoke("copy_to_clipboard", { text: linkPopover.href });
        toast.success("Link copied");
      } catch {
        toast.error("Failed to copy link");
      }
    };

    const handleUnlink = () => {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkPopover(null);
    };

    return (
      <div
        style={{
          position: "fixed",
          top: `${linkPopover.top}px`,
          left: `${linkPopover.left}px`,
          transform: "translateX(-50%)",
        }}
        onMouseDown={(e) => e.preventDefault()}
        className="z-40 flex items-center gap-1 px-2 py-1 rounded-lg bg-bg border border-border shadow-lg animate-fade-in select-none max-w-88"
      >
        <button
          type="button"
          onClick={handleOpenLink}
          title={`Open ${linkPopover.href}`}
          className="text-xs text-accent hover:underline truncate max-w-48 px-1 cursor-pointer text-left"
        >
          {linkPopover.href}
        </button>
        <div className="w-px h-3.5 bg-border mx-0.5 shrink-0" />
        <button
          type="button"
          onClick={() => {
            setLinkPopover(null);
            onAddLink();
          }}
          title="Edit link"
          className="h-6 px-1.5 rounded text-xs text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer shrink-0"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={handleCopyLink}
          title="Copy link URL"
          aria-label="Copy link URL"
          className="h-6 w-6 rounded flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer shrink-0"
        >
          <CopyIcon className="w-3.5 h-3.5 stroke-[1.7]" />
        </button>
        <button
          type="button"
          onClick={handleUnlink}
          title="Remove link"
          aria-label="Remove link"
          className="h-6 w-6 rounded flex items-center justify-center text-text-muted hover:text-red-500 hover:bg-bg-muted transition-colors cursor-pointer shrink-0"
        >
          <LinkOffIcon className="w-3.5 h-3.5 stroke-[1.7]" />
        </button>
      </div>
    );
  }

  if (!pos) return null;

  const currentBlockLabel = editor.isActive("heading", { level: 1 })
    ? "H1"
    : editor.isActive("heading", { level: 2 })
      ? "H2"
      : editor.isActive("heading", { level: 3 })
        ? "H3"
        : editor.isActive("taskList")
          ? "Task"
          : editor.isActive("bulletList")
            ? "Bullet"
            : editor.isActive("orderedList")
              ? "Numbered"
              : editor.isActive("blockquote")
                ? "Quote"
                : editor.isActive("callout")
                  ? "Callout"
                  : editor.isActive("toggleBlock")
                    ? "Toggle"
                    : "Text";

  const btnClass = (active: boolean) =>
    cn(
      "h-7 px-2 rounded flex items-center justify-center text-xs transition-colors cursor-pointer",
      active
        ? "bg-accent text-text-inverse font-medium"
        : "text-text hover:bg-bg-muted",
    );

  return (
    <div
      ref={menuRef}
      style={{
        position: "fixed",
        top: `${pos.top}px`,
        left: `${pos.left}px`,
        transform: "translateX(-50%)",
      }}
      onMouseDown={(e) => e.preventDefault()}
      className="z-40 flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-bg border border-border shadow-lg animate-fade-in select-none"
    >
      {/* Turn-into block picker */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setBlockPickerOpen((o) => !o)}
          className="h-7 px-2 rounded flex items-center gap-1 text-xs font-medium text-text hover:bg-bg-muted cursor-pointer"
          title="Turn into"
          aria-expanded={blockPickerOpen}
        >
          <span>{currentBlockLabel}</span>
          <ChevronDownIcon className="w-3 h-3 stroke-[1.8] text-text-muted" />
        </button>
        {blockPickerOpen && (
          <div
            className={cn(
              "absolute left-0 w-40 bg-bg border border-border rounded-lg shadow-lg py-1 z-50",
              pos.openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5",
            )}
          >
            {[
              {
                label: "Text",
                active:
                  !editor.isActive("heading") &&
                  !editor.isActive("bulletList") &&
                  !editor.isActive("orderedList") &&
                  !editor.isActive("taskList") &&
                  !editor.isActive("blockquote") &&
                  !editor.isActive("callout") &&
                  !editor.isActive("toggleBlock") &&
                  editor.isActive("paragraph"),
                action: () => {
                  const chain = editor.chain().focus();
                  if (editor.isActive("taskList")) chain.toggleTaskList();
                  else if (editor.isActive("bulletList")) chain.toggleBulletList();
                  else if (editor.isActive("orderedList")) chain.toggleOrderedList();
                  if (editor.isActive("blockquote")) chain.lift("blockquote");
                  if (editor.isActive("callout")) chain.lift("callout");
                  if (editor.isActive("toggleBlock")) chain.lift("toggleBlock");
                  chain.setParagraph().run();
                },
              },
              {
                label: "Heading 1",
                active: editor.isActive("heading", { level: 1 }),
                action: () =>
                  editor.chain().focus().toggleHeading({ level: 1 }).run(),
              },
              {
                label: "Heading 2",
                active: editor.isActive("heading", { level: 2 }),
                action: () =>
                  editor.chain().focus().toggleHeading({ level: 2 }).run(),
              },
              {
                label: "Heading 3",
                active: editor.isActive("heading", { level: 3 }),
                action: () =>
                  editor.chain().focus().toggleHeading({ level: 3 }).run(),
              },
              {
                label: "Bullet List",
                active: editor.isActive("bulletList"),
                action: () => editor.chain().focus().toggleBulletList().run(),
              },
              {
                label: "Numbered List",
                active: editor.isActive("orderedList"),
                action: () => editor.chain().focus().toggleOrderedList().run(),
              },
              {
                label: "Checklist",
                active: editor.isActive("taskList"),
                action: () => editor.chain().focus().toggleTaskList().run(),
              },
              {
                label: "Blockquote",
                active: editor.isActive("blockquote"),
                action: () => {
                  if (editor.isActive("blockquote")) {
                    editor.chain().focus().lift("blockquote").run();
                  } else {
                    const chain = editor.chain().focus();
                    if (editor.isActive("callout")) chain.lift("callout");
                    if (editor.isActive("toggleBlock")) chain.lift("toggleBlock");
                    chain.toggleBlockquote().run();
                  }
                },
              },
              {
                label: "Callout",
                active: editor.isActive("callout"),
                action: () => {
                  if (editor.isActive("callout")) {
                    editor.chain().focus().lift("callout").run();
                  } else {
                    const chain = editor.chain().focus();
                    if (editor.isActive("blockquote")) chain.lift("blockquote");
                    if (editor.isActive("toggleBlock")) chain.lift("toggleBlock");
                    chain.wrapIn("callout", { calloutType: "note" }).run();
                  }
                },
              },
              {
                label: "Toggle Block",
                active: editor.isActive("toggleBlock"),
                action: () => {
                  if (editor.isActive("toggleBlock")) {
                    editor.chain().focus().lift("toggleBlock").run();
                  } else {
                    const chain = editor.chain().focus();
                    if (editor.isActive("blockquote")) chain.lift("blockquote");
                    if (editor.isActive("callout")) chain.lift("callout");
                    chain
                      .wrapIn("toggleBlock", { summary: "Toggle section", open: true })
                      .run();
                  }
                },
              },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => {
                  opt.action();
                  setBlockPickerOpen(false);
                }}
                className={cn(
                  "w-full text-left px-2.5 py-1.5 text-xs cursor-pointer transition-colors flex items-center justify-between gap-2",
                  opt.active
                    ? "bg-bg-muted font-semibold text-text"
                    : "text-text-muted hover:bg-bg-muted hover:text-text",
                )}
              >
                <span>{opt.label}</span>
                {opt.active && (
                  <CheckIcon className="w-3 h-3 stroke-[2.2] text-accent shrink-0" />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="w-px h-4 bg-border mx-0.5" />

      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBold().run()}
        className={btnClass(editor.isActive("bold"))}
        title="Bold"
      >
        <BoldIcon className="w-3.75 h-3.75 stroke-[1.8]" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleItalic().run()}
        className={btnClass(editor.isActive("italic"))}
        title="Italic"
      >
        <ItalicIcon className="w-3.75 h-3.75 stroke-[1.8]" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleStrike().run()}
        className={btnClass(editor.isActive("strike"))}
        title="Strikethrough"
      >
        <StrikethroughIcon className="w-3.75 h-3.75 stroke-[1.8]" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleCode().run()}
        className={btnClass(editor.isActive("code"))}
        title="Inline code"
      >
        <InlineCodeIcon className="w-3.75 h-3.75 stroke-[1.8]" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleHighlight().run()}
        className={btnClass(editor.isActive("alderpadHighlight"))}
        title="Highlight (==text==)"
      >
        <span className="px-1 rounded bg-[var(--color-highlight)] text-text font-semibold text-[11px] leading-tight">
          H
        </span>
      </button>

      <div className="w-px h-4 bg-border mx-0.5" />

      <button
        type="button"
        onClick={onAddLink}
        className={btnClass(editor.isActive("link"))}
        title="Add link"
      >
        <LinkIcon className="w-3.75 h-3.75 stroke-[1.8]" />
      </button>
    </div>
  );
}
