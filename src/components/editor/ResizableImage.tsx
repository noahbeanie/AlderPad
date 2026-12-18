import Image from "@tiptap/extension-image";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { JSONContent } from "@tiptap/core";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { dirname, join } from "@tauri-apps/api/path";
import { useOptionalNotes } from "../../context/NotesContext";
import { isSafeRelativeAssetPath } from "../../lib/utils";
import { TrashIcon, XIcon } from "../icons";

function isDirectImageUrl(src: string): boolean {
  if (!src) return true;
  return (
    /^(https?:|data:|blob:|asset:|file:|tauri:)/i.test(src) ||
    src.startsWith("/") ||
    /^[a-zA-Z]:[\\/]/.test(src)
  );
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function ResizableImageView({
  node,
  updateAttributes,
  deleteNode,
  editor,
  selected,
}: ReactNodeViewProps) {
  const { src, alt, title, width } = node.attrs;
  const notesCtx = useOptionalNotes();
  const notesFolder = notesCtx?.notesFolder ?? null;
  const imgRef = useRef<HTMLImageElement>(null);
  const [resizingWidth, setResizingWidth] = useState<number | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [resolvedSrc, setResolvedSrc] = useState<string>(() =>
    isDirectImageUrl(src || "") ? src || "" : "",
  );

  useEffect(() => {
    const rawSrc = typeof src === "string" ? src : "";
    if (!rawSrc || isDirectImageUrl(rawSrc)) {
      setResolvedSrc(rawSrc);
      return;
    }

    let cancelled = false;
    const resolveRelativePath = async () => {
      try {
        // In Preview Mode (outside NotesProvider), resolve relative paths against the previewed file's folder
        let baseDir = notesFolder;
        if (!baseDir) {
          const params = new URLSearchParams(window.location.search);
          const previewFile =
            params.get("mode") === "preview" ? params.get("file") : null;
          if (previewFile) {
            baseDir = await dirname(previewFile);
          } else {
            baseDir = await invoke<string | null>("get_notes_folder");
          }
        }
        if (!baseDir || cancelled) return;
        if (!isSafeRelativeAssetPath(rawSrc)) {
          setResolvedSrc("");
          return;
        }
        const cleanRelative = rawSrc.replace(/^\.[\\/]/, "");
        const absolutePath = await join(baseDir, cleanRelative);
        if (!cancelled) {
          setResolvedSrc(convertFileSrc(absolutePath));
        }
      } catch {
        if (!cancelled) {
          setResolvedSrc(rawSrc);
        }
      }
    };

    resolveRelativePath();
    return () => {
      cancelled = true;
    };
  }, [src, notesFolder]);

  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const handleResizeMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCleanupRef.current?.();
      const startX = e.clientX;
      const startWidth =
        imgRef.current?.getBoundingClientRect().width ??
        (typeof width === "number" ? width : 480);

      const cleanup = () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
        window.removeEventListener("blur", handleBlur);
        dragCleanupRef.current = null;
      };

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const delta = moveEvent.clientX - startX;
        const nextWidth = Math.max(120, Math.round(startWidth + delta));
        setResizingWidth(nextWidth);
      };

      const handleMouseUp = (upEvent: MouseEvent) => {
        cleanup();
        const delta = upEvent.clientX - startX;
        const finalWidth = Math.max(120, Math.round(startWidth + delta));
        setResizingWidth(null);
        updateAttributes({ width: finalWidth });
      };

      const handleBlur = () => {
        cleanup();
        setResizingWidth(null);
      };

      dragCleanupRef.current = cleanup;
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      window.addEventListener("blur", handleBlur);
    },
    [width, updateAttributes],
  );

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setLightboxOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [lightboxOpen]);

  const appliedWidth =
    resizingWidth ?? (typeof width === "number" && width > 0 ? width : undefined);
  const displaySrc = resolvedSrc || src;

  return (
    <NodeViewWrapper
      as="div"
      className={`alderpad-image-wrapper group ${selected ? "is-selected" : ""}`}
      style={{ width: appliedWidth ? `${appliedWidth}px` : undefined }}
    >
      <img
        ref={imgRef}
        src={displaySrc}
        alt={alt || ""}
        title={title || undefined}
        style={{ width: appliedWidth ? "100%" : undefined }}
        onClick={() => setLightboxOpen(true)}
        draggable={false}
      />

      {/* Subtle right-edge resize handle */}
      {editor.isEditable && (
        <div
          contentEditable={false}
          onMouseDown={handleResizeMouseDown}
          title="Drag to resize image"
          className={`alderpad-block-remove transition-opacity absolute top-1/2 -translate-y-1/2 right-1.5 w-1.5 h-10 rounded-full hover:bg-accent cursor-ew-resize shadow-sm ${
            resizingWidth !== null ? "opacity-100 bg-accent" : "opacity-0 group-hover:opacity-100 bg-text/60"
          }`}
        />
      )}

      {/* Top-right hover actions (reset width + remove) */}
      {(appliedWidth || editor.isEditable) && (
        <div
          contentEditable={false}
          className={`alderpad-block-remove transition-opacity absolute top-2 right-2 flex items-center gap-1 ${
            resizingWidth !== null
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
          }`}
        >
          {appliedWidth && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                updateAttributes({ width: null });
              }}
              className="h-6 px-2 rounded bg-bg/90 backdrop-blur-xs border border-border text-2xs text-text-muted hover:text-text cursor-pointer shadow-sm"
            >
              {appliedWidth}px · Reset
            </button>
          )}
          {editor.isEditable && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                deleteNode();
                editor.commands.focus();
              }}
              title="Remove image"
              aria-label="Remove image"
              className="inline-flex items-center justify-center w-6 h-6 rounded bg-bg/90 backdrop-blur-xs border border-border text-text-muted hover:text-red-500 hover:border-red-500/35 hover:bg-bg transition-colors cursor-pointer shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-red-500/40"
            >
              <TrashIcon className="w-3.5 h-3.5 stroke-[1.7]" />
            </button>
          )}
        </div>
      )}

      {/* Click-to-zoom lightbox */}
      {lightboxOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6 animate-fade-in cursor-zoom-out"
            onClick={() => setLightboxOpen(false)}
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              aria-label="Close image preview"
              className="fixed top-4 right-4 p-2 rounded-full bg-bg/90 text-text hover:bg-bg border border-border shadow-lg cursor-pointer"
            >
              <XIcon className="w-5 h-5 stroke-[1.7]" />
            </button>
            <img
              src={displaySrc}
              alt={alt || ""}
              className="max-w-[92vw] max-h-[90vh] object-contain rounded-lg shadow-2xl cursor-default"
              onClick={(e) => e.stopPropagation()}
            />
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  );
}

export const ResizableImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => {
          const w = el.getAttribute("width");
          return w ? Number(w) || null : null;
        },
        renderHTML: (attrs) => (attrs.width ? { width: attrs.width } : {}),
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ResizableImageView);
  },

  renderMarkdown(node: JSONContent) {
    const src = String(node.attrs?.src || "");
    const alt = String(node.attrs?.alt || "");
    const title = node.attrs?.title ? String(node.attrs.title) : "";
    const width = node.attrs?.width;
    if (width) {
      const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : "";
      return `<img src="${escapeHtmlAttr(src)}" alt="${escapeHtmlAttr(alt)}"${titleAttr} width="${width}" />`;
    }
    const formattedSrc = /[\s()]/.test(src) ? `<${src}>` : src;
    const escapedAlt = alt.replace(/([[\]])/g, "\\$1");
    if (title) {
      const escapedTitle = title.replace(/"/g, '\\"');
      return `![${escapedAlt}](${formattedSrc} "${escapedTitle}")`;
    }
    return `![${escapedAlt}](${formattedSrc})`;
  },
});
