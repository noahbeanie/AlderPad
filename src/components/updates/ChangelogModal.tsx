import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import changelogRaw from "../../../CHANGELOG.md?raw";
import { parseChangelog, type ChangelogEntry } from "../../lib/changelog";
import { cn } from "../../lib/utils";
import { useUpdates } from "../../context/UpdateContext";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ExternalLinkIcon,
  XIcon,
} from "../icons";
import { Button } from "../ui";
import { SettingsBadge } from "../settings/SettingsPrimitives";
import { formatReleaseDate, ReleaseNotesContent } from "./ReleaseNotesContent";

const RELEASES_URL = "https://github.com/noahbeanie/AlderPad/releases";
const BUNDLED_ENTRIES = parseChangelog(changelogRaw);

interface ChangelogModalProps {
  open: boolean;
  onClose: () => void;
  currentVersion?: string;
  onOpenUrl: (url: string) => void;
}

export function ChangelogModal({
  open,
  onClose,
  currentVersion,
  onOpenUrl,
}: ChangelogModalProps) {
  const { updateInfo, status } = useUpdates();

  const entries = useMemo<ChangelogEntry[]>(() => {
    const hasPending =
      updateInfo &&
      (status === "available" ||
        status === "downloading" ||
        status === "installing") &&
      !BUNDLED_ENTRIES.some((e) => e.version === updateInfo.version);

    if (!hasPending) return BUNDLED_ENTRIES;

    return [
      {
        version: updateInfo.version,
        date: updateInfo.date,
        body: updateInfo.body?.trim() ?? "",
        isUpcoming: true,
      },
      ...BUNDLED_ENTRIES,
    ];
  }, [updateInfo, status]);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedIndex(0);
  }, [open]);

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
    const candidates = dialogRef.current?.querySelectorAll<HTMLElement>(
      '[aria-current="page"], [role="tab"][aria-selected="true"]',
    );
    const activeBtn = candidates
      ? Array.from(candidates).find((el) => el.offsetParent !== null)
      : undefined;
    activeBtn?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedIndex, open]);

  const selectPrev = useCallback(() => {
    setSelectedIndex((i) => Math.max(0, i - 1));
  }, []);

  const selectNext = useCallback(() => {
    setSelectedIndex((i) => Math.max(0, Math.min(entries.length - 1, i + 1)));
  }, [entries.length]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const active = document.activeElement;
        if (!active || dialogRef.current?.contains(active)) {
          e.preventDefault();
          if (e.key === "ArrowLeft") selectPrev();
          else selectNext();
        }
        return;
      }

      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const active = document.activeElement;
        const canScrollNotes =
          contentRef.current &&
          contentRef.current.scrollHeight > contentRef.current.clientHeight + 2;
        if (
          active?.closest("nav[aria-label='Release versions']") ||
          (!canScrollNotes && (!active || dialogRef.current?.contains(active)))
        ) {
          e.preventDefault();
          if (e.key === "ArrowUp") selectPrev();
          else selectNext();
        }
        return;
      }

      if (e.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
        );
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === dialogRef.current)
        ) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    [onClose, selectPrev, selectNext],
  );

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => dialogRef.current?.focus());
    return () => {
      cancelAnimationFrame(raf);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, handleKeyDown]);

  if (!open) return null;

  const safeIndex = Math.max(
    0,
    Math.min(selectedIndex, Math.max(0, entries.length - 1)),
  );
  const selected = entries[safeIndex];
  const selectedDate = formatReleaseDate(selected?.date);
  const canGoNewer = safeIndex > 0;
  const canGoOlder = safeIndex < entries.length - 1;

  return createPortal(
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="changelog-modal-title"
      tabIndex={-1}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/45 dark:bg-black/65 backdrop-blur-xs animate-fade-in"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="relative w-full max-w-2xl h-[min(520px,80vh)] mx-4 bg-bg rounded-xl shadow-2xl border border-border animate-slide-down overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 pl-5 pr-3.5 py-3.5 border-b border-border flex-none">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2
              id="changelog-modal-title"
              className="text-base font-semibold tracking-[-0.01em] text-text"
            >
              Changelog
            </h2>
            {entries.length > 0 && (
              <span className="text-xs text-text-muted tabular-nums">
                {entries.length} {entries.length === 1 ? "release" : "releases"}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close changelog"
            className="p-1.5 rounded-lg text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer shrink-0"
          >
            <XIcon className="w-4 h-4 stroke-[1.8]" />
          </button>
        </div>

        {/* Mobile / narrow version strip */}
        {entries.length > 1 && (
          <div
            className="flex sm:hidden items-center gap-1.5 overflow-x-auto px-3 py-2 border-b border-border bg-bg-secondary/40 flex-none"
            role="tablist"
            aria-label="Versions"
          >
            {entries.map((entry, idx) => {
              const isSelected = idx === safeIndex;
              return (
                <button
                  key={entry.version}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSelectedIndex(idx)}
                  className={cn(
                    "px-2.5 py-1 rounded-lg text-xs font-mono shrink-0 transition-colors cursor-pointer",
                    isSelected
                      ? "bg-bg text-text shadow-2xs ring-1 ring-border font-medium"
                      : "text-text-muted hover:text-text hover:bg-bg-muted/70",
                  )}
                >
                  v{entry.version}
                </button>
              );
            })}
          </div>
        )}

        {/* Body: version rail + release notes */}
        <div className="flex-1 min-h-0 flex">
          {/* Desktop version rail */}
          <nav
            aria-label="Release versions"
            className="hidden sm:flex flex-col w-44 shrink-0 border-r border-border bg-bg-secondary/40 overflow-y-auto p-2 gap-0.5 select-none"
          >
            {entries.map((entry, idx) => {
              const isSelected = idx === safeIndex;
              const isCurrent =
                Boolean(currentVersion) && entry.version === currentVersion;
              const formattedDate = formatReleaseDate(entry.date);

              return (
                <button
                  key={entry.version}
                  type="button"
                  onClick={() => setSelectedIndex(idx)}
                  aria-current={isSelected ? "page" : undefined}
                  className={cn(
                    "w-full text-left px-2.5 py-2 rounded-lg transition-colors cursor-pointer",
                    isSelected
                      ? "bg-bg text-text shadow-2xs ring-1 ring-border"
                      : "text-text-muted hover:text-text hover:bg-bg-muted/60",
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-[13px] font-medium truncate">
                      v{entry.version}
                    </span>
                    {entry.isUpcoming ? (
                      <span className="text-[10px] font-medium px-1.5 py-0.25 rounded-full bg-accent/15 text-accent shrink-0">
                        New
                      </span>
                    ) : isCurrent ? (
                      <span className="text-[10px] font-medium px-1.5 py-0.25 rounded-full bg-bg-muted text-text-muted shrink-0">
                        Current
                      </span>
                    ) : null}
                  </div>
                  {formattedDate && (
                    <div className="text-[11px] text-text-muted/80 mt-0.5 truncate">
                      {formattedDate}
                    </div>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Selected release content */}
          <div ref={contentRef} className="flex-1 min-w-0 overflow-y-auto px-5 py-4">
            {selected ? (
              <div>
                <div className="flex items-center justify-between gap-2 flex-wrap pb-3 mb-4 border-b border-border/70">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold font-mono text-text">
                      v{selected.version}
                    </h3>
                    {selected.isUpcoming && (
                      <SettingsBadge tone="accent">Update</SettingsBadge>
                    )}
                    {Boolean(currentVersion) &&
                      selected.version === currentVersion && (
                        <SettingsBadge>Current</SettingsBadge>
                      )}
                  </div>
                  {selectedDate && (
                    <span className="text-xs text-text-muted">
                      {selectedDate}
                    </span>
                  )}
                </div>

                {selected.body ? (
                  <ReleaseNotesContent body={selected.body} />
                ) : (
                  <p className="text-sm text-text-muted">
                    No notes were included for this release.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm text-text-muted">
                No changelog entries available.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-border bg-bg-secondary/50 flex-none">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenUrl(RELEASES_URL)}
            className="gap-1.5 text-text-muted hover:text-text"
          >
            All Releases
            <ExternalLinkIcon className="w-3.5 h-3.5 stroke-[1.6]" />
          </Button>

          {entries.length > 1 && (
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={selectPrev}
                disabled={!canGoNewer}
                className="gap-1 bg-bg"
                aria-label="Newer release"
              >
                <ArrowLeftIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                Newer
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={selectNext}
                disabled={!canGoOlder}
                className="gap-1 bg-bg"
                aria-label="Older release"
              >
                Older
                <ArrowRightIcon className="w-3.5 h-3.5 stroke-[1.7]" />
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
