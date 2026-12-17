import { useEffect, useCallback, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DownloadIcon,
  ExternalLinkIcon,
  SpinnerIcon,
  XIcon,
} from "../icons";
import { Button } from "../ui";
import { useUpdates } from "../../context/UpdateContext";

interface PatchNotesModalProps {
  open: boolean;
  onClose: () => void;
}

/** Format an ISO-8601 release timestamp into a short, readable local date. */
function formatReleaseDate(raw?: string): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** Safely render inline **bold** and `code` spans without HTML injection. */
function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-text">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="font-mono text-[12px] px-1 py-0.25 rounded bg-bg-muted text-text"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

/** Render simple CHANGELOG-style markdown (headings, bullets, paragraphs). */
function renderReleaseNotes(body: string): ReactNode[] {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let key = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={key++} className="space-y-2.5">
        {listItems.map((item, idx) => (
          <li
            key={idx}
            className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-text-muted"
          >
            <span
              className="mt-2 w-1.5 h-1.5 rounded-full bg-accent/80 shrink-0"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">{renderInline(item)}</span>
          </li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      continue;
    }

    flushList();

    const headingMatch = line.match(/^#{1,4}\s+(.*)$/);
    if (headingMatch) {
      blocks.push(
        <h3
          key={key++}
          className="text-xs font-semibold uppercase tracking-[0.05em] text-text-muted/85 pt-2 first:pt-0"
        >
          {renderInline(headingMatch[1])}
        </h3>,
      );
      continue;
    }

    blocks.push(
      <p key={key++} className="text-[13.5px] leading-relaxed text-text-muted">
        {renderInline(line)}
      </p>,
    );
  }

  flushList();
  return blocks;
}

export function PatchNotesModal({ open, onClose }: PatchNotesModalProps) {
  const {
    status,
    updateInfo,
    progress,
    fallbackDownloadOnly,
    triggerUpdate,
    openReleasePage,
  } = useUpdates();

  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
        return;
      }

      if (e.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
        );
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    [onClose],
  );

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, handleKeyDown]);

  if (!open || !updateInfo) return null;

  const isBusy = status === "downloading" || status === "installing";
  const releaseDate = formatReleaseDate(updateInfo.date);
  const notesBody = updateInfo.body?.trim();

  return createPortal(
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="patch-notes-title"
      tabIndex={-1}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/45 dark:bg-black/65 backdrop-blur-xs animate-fade-in"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="relative w-full max-w-lg max-h-[80vh] mx-4 bg-bg rounded-xl shadow-2xl border border-border animate-slide-down overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pl-5 pr-3.5 py-4 border-b border-border flex-none">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-bg-secondary border border-border/80 flex items-center justify-center shrink-0">
              <img
                src="/alderpad-icon.png"
                alt="AlderPad"
                className="w-6 h-6 object-contain select-none"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="patch-notes-title"
                  className="text-base font-semibold tracking-[-0.01em] text-text"
                >
                  What&apos;s new in v{updateInfo.version}
                </h2>
                <span className="text-[11px] font-medium px-1.5 py-0.25 rounded-full bg-accent/12 text-accent">
                  Update
                </span>
              </div>
              <p className="text-xs text-text-muted mt-0.5">
                Current: v{updateInfo.currentVersion}
                {releaseDate ? ` · Released ${releaseDate}` : ""}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close patch notes"
            className="p-1.5 rounded-lg text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer shrink-0"
          >
            <XIcon className="w-4 h-4 stroke-[1.8]" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {notesBody ? (
            renderReleaseNotes(notesBody)
          ) : (
            <p className="text-sm text-text-muted">
              No release notes were included for this version. You can view the
              full release details on GitHub.
            </p>
          )}
        </div>

        {/* Inline progress bar while downloading/installing */}
        {isBusy && (
          <div className="px-5 pb-3 space-y-1.5 flex-none">
            <div className="flex items-center justify-between text-xs text-text-muted">
              <span>
                {status === "installing"
                  ? "Installing update & restarting…"
                  : `Downloading AlderPad v${updateInfo.version}…`}
              </span>
              {status === "downloading" && progress !== null && (
                <span className="font-mono tabular-nums">{progress}%</span>
              )}
            </div>
            <div className="h-1.5 w-full rounded-full bg-bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-150"
                style={{
                  width:
                    status === "installing"
                      ? "100%"
                      : progress !== null
                        ? `${Math.max(4, progress)}%`
                        : "35%",
                }}
              />
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-border bg-bg-secondary/50 flex-none">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void openReleasePage()}
            className="gap-1.5 text-text-muted hover:text-text -ml-2"
          >
            View on GitHub
            <ExternalLinkIcon className="w-3.5 h-3.5 stroke-[1.6]" />
          </Button>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose} className="bg-bg">
              Later
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={isBusy}
              onClick={() => void triggerUpdate()}
              className="gap-1.5"
            >
              {isBusy ? (
                <SpinnerIcon className="w-3.5 h-3.5 stroke-[1.7] animate-spin" />
              ) : (
                <DownloadIcon className="w-3.5 h-3.5 stroke-[1.7]" />
              )}
              {status === "installing"
                ? "Installing…"
                : status === "downloading"
                  ? progress !== null
                    ? `Downloading ${progress}%`
                    : "Downloading…"
                  : fallbackDownloadOnly
                    ? `Download v${updateInfo.version}`
                    : "Update & Restart"}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
