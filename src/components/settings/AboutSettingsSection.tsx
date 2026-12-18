import { useState, useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { Button } from "../ui";
import {
  DownloadIcon,
  ExternalLinkIcon,
  GithubIcon,
  NoteIcon,
  RefreshCwIcon,
  SpinnerIcon,
} from "../icons";
import { useUpdates } from "../../context/UpdateContext";
import { getErrorMessage } from "../../lib/utils";
import { ChangelogModal } from "../updates/ChangelogModal";
import { ReleaseNotesContent } from "../updates/ReleaseNotesContent";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
  SettingsBadge,
} from "./SettingsPrimitives";

export function AboutSettingsSection() {
  const [appVersion, setAppVersion] = useState<string>("");
  const [changelogOpen, setChangelogOpen] = useState(false);
  const {
    status,
    updateInfo,
    progress,
    error,
    fallbackDownloadOnly,
    checkForUpdates,
    installUpdate,
    openReleasePage,
  } = useUpdates();

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
  }, []);

  const handleOpenUrl = async (url: string) => {
    try {
      await invoke("open_url_safe", { url });
    } catch (err) {
      console.error("Failed to open URL:", err);
      toast.error(getErrorMessage(err, "Failed to open URL"));
    }
  };

  const isBusy =
    status === "checking" ||
    status === "downloading" ||
    status === "installing";

  return (
    <div className="space-y-6">
      <SettingsHeader title="About" />

      <SettingsCard>
        <div className="p-5 flex items-center gap-4">
          <div className="w-13 h-13 rounded-2xl bg-bg border border-border flex items-center justify-center shrink-0 shadow-xs">
            <img
              src="/alderpad-icon.png"
              alt="AlderPad"
              className="w-9 h-9 object-contain drop-shadow-xs select-none"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-semibold tracking-[-0.015em] text-text">
                AlderPad
              </h2>
              <SettingsBadge className="font-mono">
                v{appVersion || "…"}
              </SettingsBadge>
            </div>
            <div className="flex items-center gap-2 mt-3 flex-wrap">
              <Button
                onClick={() => setChangelogOpen(true)}
                variant="outline"
                size="sm"
                className="gap-1.5"
              >
                <NoteIcon className="w-4 h-4 stroke-[1.6]" />
                Changelog
              </Button>
              <Button
                onClick={() =>
                  handleOpenUrl("https://github.com/noahbeanie/AlderPad")
                }
                variant="outline"
                size="sm"
                className="gap-1.5"
              >
                <GithubIcon className="w-4 h-4 stroke-[1.6]" />
                GitHub
              </Button>
              <Button
                onClick={() =>
                  handleOpenUrl(
                    "https://github.com/noahbeanie/AlderPad/issues",
                  )
                }
                variant="ghost"
                size="sm"
                className="gap-1.5"
              >
                Report an Issue
                <ExternalLinkIcon className="w-3.5 h-3.5 stroke-[1.6]" />
              </Button>
            </div>
          </div>
        </div>
      </SettingsCard>

      {/* Updates */}
      <SettingsSection title="Updates">
        <SettingsCard>
          <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-text">
                  {status === "available" && updateInfo
                    ? `AlderPad v${updateInfo.version} is available`
                    : status === "downloading" && updateInfo
                      ? `Downloading v${updateInfo.version}…`
                      : status === "installing"
                        ? "Installing update…"
                        : status === "checking"
                          ? "Checking for updates…"
                          : status === "up-to-date"
                            ? "You're up to date"
                            : status === "error"
                              ? "Update check failed"
                              : "Automatic updates"}
                </span>
                {status === "available" && updateInfo && (
                  <SettingsBadge tone="accent">New</SettingsBadge>
                )}
              </div>
              <p
                className={
                  status === "error" && error
                    ? "text-xs text-danger mt-0.5"
                    : "text-xs text-text-muted mt-0.5"
                }
              >
                {status === "available" && fallbackDownloadOnly
                  ? "This install format can't self-update automatically — download the latest installer from GitHub."
                  : status === "available" && updateInfo
                    ? `Current version v${updateInfo.currentVersion}. Updates install in place and relaunch AlderPad.`
                    : status === "downloading" && progress !== null
                      ? `${progress}% downloaded`
                      : status === "error" && error
                        ? error
                        : "Checks GitHub Releases automatically in the background."}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {status === "available" && updateInfo ? (
                fallbackDownloadOnly ? (
                  <Button
                    onClick={() => void openReleasePage()}
                    variant="primary"
                    size="sm"
                    className="gap-1.5"
                  >
                    <DownloadIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                    Download v{updateInfo.version}
                  </Button>
                ) : (
                  <Button
                    onClick={() => void installUpdate()}
                    variant="primary"
                    size="sm"
                    className="gap-1.5"
                  >
                    <DownloadIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                    Update &amp; Restart
                  </Button>
                )
              ) : (
                <Button
                  onClick={() => void checkForUpdates({ silent: false })}
                  disabled={isBusy}
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                >
                  {isBusy ? (
                    <SpinnerIcon className="w-3.5 h-3.5 stroke-[1.7] animate-spin" />
                  ) : (
                    <RefreshCwIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                  )}
                  {status === "checking"
                    ? "Checking…"
                    : status === "downloading"
                      ? "Downloading…"
                      : status === "installing"
                        ? "Installing…"
                        : status === "error"
                          ? "Try Again"
                          : "Check for Updates"}
                </Button>
              )}
            </div>
          </div>

          {(status === "downloading" || status === "installing") && (
            <div className="px-4 py-3">
              <div className="h-1.5 w-full rounded-full bg-bg-muted overflow-hidden">
                {status === "downloading" && progress === null ? (
                  <div className="h-full rounded-full bg-accent animate-indeterminate" />
                ) : (
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-150"
                    style={{
                      width:
                        status === "installing"
                          ? "100%"
                          : `${Math.max(4, progress ?? 0)}%`,
                    }}
                  />
                )}
              </div>
            </div>
          )}

          {updateInfo?.body &&
            (status === "available" ||
              status === "downloading" ||
              status === "installing") && (
              <div className="px-4 py-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-text-muted">
                    Release Notes
                  </div>
                  <button
                    type="button"
                    onClick={() => void openReleasePage()}
                    className="inline-flex items-center gap-1 text-xs text-text-muted hover:text-text transition-colors cursor-pointer"
                  >
                    View on GitHub
                    <ExternalLinkIcon className="w-3 h-3 stroke-[1.7]" />
                  </button>
                </div>
                <div className="max-h-44 overflow-y-auto pr-1">
                  <ReleaseNotesContent body={updateInfo.body} compact />
                </div>
              </div>
            )}
        </SettingsCard>
      </SettingsSection>

      <ChangelogModal
        open={changelogOpen}
        onClose={() => setChangelogOpen(false)}
        currentVersion={appVersion || undefined}
        onOpenUrl={(url) => void handleOpenUrl(url)}
      />
    </div>
  );
}
