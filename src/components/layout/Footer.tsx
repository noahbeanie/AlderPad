import { memo, useEffect, useState } from "react";
import {
  DownloadIcon,
  NoteIcon,
  SettingsIcon,
  SpinnerIcon,
  XIcon,
} from "../icons";
import { useShortcuts } from "../../context/ThemeContext";
import { useUpdates } from "../../context/UpdateContext";
import { PatchNotesModal } from "../updates/PatchNotesModal";

interface FooterProps {
  onOpenSettings?: () => void;
}

export const Footer = memo(function Footer({ onOpenSettings }: FooterProps) {
  const { getShortcutLabel } = useShortcuts();
  const [patchNotesOpen, setPatchNotesOpen] = useState(false);
  const {
    status,
    updateInfo,
    progress,
    fallbackDownloadOnly,
    hasAvailableUpdate,
    isBannerDismissed,
    triggerUpdate,
    dismissUpdateBanner,
  } = useUpdates();
  const settingsShortcut = getShortcutLabel("openSettings");

  const isBusy = status === "downloading" || status === "installing";
  const showUpdatePill =
    hasAvailableUpdate && updateInfo !== null && (!isBannerDismissed || isBusy);

  useEffect(() => {
    if (!hasAvailableUpdate || !updateInfo) {
      setPatchNotesOpen(false);
    }
  }, [hasAvailableUpdate, updateInfo]);

  return (
    <div className="shrink-0 border-t border-border/70 px-2 py-1.5 space-y-1">
      {showUpdatePill && updateInfo && (
        <div className="group/update overflow-hidden rounded-lg border border-accent/25 bg-accent/8 hover:bg-accent/14 transition-colors">
          <div className="flex items-center">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void triggerUpdate()}
              title={
                isBusy
                  ? status === "installing"
                    ? "Installing update…"
                    : `Downloading AlderPad v${updateInfo.version}…`
                  : fallbackDownloadOnly
                    ? `Open GitHub Releases to download AlderPad v${updateInfo.version}`
                    : `Click to update to AlderPad v${updateInfo.version} and restart`
              }
              className="flex-1 min-w-0 pl-2.5 pr-1 py-1.75 flex items-center gap-1.5 text-left cursor-pointer disabled:cursor-default"
            >
              {isBusy ? (
                <SpinnerIcon className="w-3.5 h-3.5 stroke-[1.8] text-accent animate-spin shrink-0" />
              ) : (
                <DownloadIcon className="w-3.5 h-3.5 stroke-[1.8] text-accent shrink-0" />
              )}
              <span className="flex-1 min-w-0 text-[12.5px] font-medium text-text truncate">
                {status === "installing"
                  ? "Installing…"
                  : status === "downloading"
                    ? "Updating…"
                    : fallbackDownloadOnly
                      ? `Download v${updateInfo.version}`
                      : "Update available"}
              </span>
              {!fallbackDownloadOnly && (
                <span className="text-[11px] font-mono text-accent shrink-0 tabular-nums">
                  {status === "downloading" && progress !== null
                    ? `${progress}%`
                    : `v${updateInfo.version}`}
                </span>
              )}
            </button>

            <div className="flex items-center gap-0.5 mr-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setPatchNotesOpen(true);
                }}
                title={`View patch notes for v${updateInfo.version}`}
                aria-label="View patch notes"
                className="p-1 rounded-md text-text-muted/75 hover:text-text hover:bg-bg-muted/80 opacity-75 group-hover/update:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0"
              >
                <NoteIcon className="w-3.25 h-3.25 stroke-[1.8]" />
              </button>

              {!isBusy && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    dismissUpdateBanner();
                  }}
                  title="Dismiss until next version"
                  aria-label="Dismiss update notification"
                  className="p-1 rounded-md text-text-muted/70 hover:text-text hover:bg-bg-muted/80 opacity-60 group-hover/update:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0"
                >
                  <XIcon className="w-3 h-3 stroke-[1.9]" />
                </button>
              )}
            </div>
          </div>

          {isBusy && (
            <div className="h-0.5 w-full bg-accent/15 overflow-hidden">
              {status === "downloading" && progress === null ? (
                <div className="h-full bg-accent animate-indeterminate" />
              ) : (
                <div
                  className="h-full bg-accent transition-[width] duration-150"
                  style={{
                    width:
                      status === "installing"
                        ? "100%"
                        : `${Math.max(6, progress ?? 0)}%`,
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={onOpenSettings}
        title={
          hasAvailableUpdate && updateInfo
            ? `Settings — AlderPad v${updateInfo.version} available (${settingsShortcut})`
            : `Settings (${settingsShortcut})`
        }
        className="group/settings w-full h-8.5 px-2.5 rounded-lg flex items-center gap-2.5 text-[13.5px] text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
      >
        <span className="relative shrink-0">
          <SettingsIcon className="w-4 h-4 stroke-[1.6]" />
          {hasAvailableUpdate && isBannerDismissed && !isBusy && (
            <span
              className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-accent ring-2 ring-bg-secondary"
              aria-hidden="true"
            />
          )}
        </span>
        <span className="flex-1 text-left truncate">Settings</span>
        <span className="text-[11px] text-text-muted/60 opacity-0 group-hover/settings:opacity-100 transition-opacity shrink-0">
          {settingsShortcut}
        </span>
      </button>

      <PatchNotesModal
        open={patchNotesOpen}
        onClose={() => setPatchNotesOpen(false)}
      />
    </div>
  );
});
