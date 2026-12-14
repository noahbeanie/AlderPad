import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "installing"
  | "up-to-date"
  | "error";

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  body?: string;
  date?: string;
}

interface UpdateContextValue {
  status: UpdateStatus;
  updateInfo: UpdateInfo | null;
  progress: number | null;
  error: string | null;
  fallbackDownloadOnly: boolean;
  hasAvailableUpdate: boolean;
  isBannerDismissed: boolean;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<void>;
  installUpdate: () => Promise<void>;
  triggerUpdate: () => Promise<void>;
  dismissUpdateBanner: () => void;
  openReleasePage: () => Promise<void>;
}

const DISMISSED_VERSION_KEY = "alderpad:dismissedUpdateVersion";
const RELEASES_URL = "https://github.com/noahbeanie/AlderPad/releases/latest";

const UpdateContext = createContext<UpdateContextValue | null>(null);

function getDismissedVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY);
  } catch {
    return null;
  }
}

function setDismissedVersion(version: string) {
  try {
    localStorage.setItem(DISMISSED_VERSION_KEY, version);
  } catch {
    // ignore storage errors
  }
}

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fallbackDownloadOnly, setFallbackDownloadOnly] = useState(false);
  const [dismissedVersion, setDismissedVersionState] = useState<string | null>(
    () => getDismissedVersion(),
  );

  const pendingUpdateRef = useRef<Update | null>(null);
  const busyRef = useRef(false);
  const selfUpdateSupportedRef = useRef<boolean>(true);

  useEffect(() => {
    invoke<boolean>("can_self_update")
      .then((supported) => {
        selfUpdateSupportedRef.current = supported;
        if (!supported) {
          setFallbackDownloadOnly(true);
        }
      })
      .catch(() => {});
  }, []);

  const dismissUpdateBanner = useCallback(() => {
    if (!updateInfo) return;
    setDismissedVersion(updateInfo.version);
    setDismissedVersionState(updateInfo.version);
  }, [updateInfo]);

  const releasePendingUpdate = useCallback(() => {
    const prev = pendingUpdateRef.current;
    pendingUpdateRef.current = null;
    if (prev) {
      void prev.close().catch(() => {});
    }
  }, []);

  const openReleasePage = useCallback(async () => {
    try {
      await invoke("open_url_safe", { url: RELEASES_URL });
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not open releases page",
      );
    }
  }, []);

  const installUpdate = useCallback(async () => {
    const update = pendingUpdateRef.current;
    if (!update || busyRef.current) return;

    busyRef.current = true;
    setStatus("downloading");
    setProgress(0);
    setError(null);

    const toastId = "alderpad-update-progress";
    toast.loading(`Downloading AlderPad v${update.version}…`, { id: toastId });

    let totalBytes = 0;
    let downloadedBytes = 0;

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          setProgress(totalBytes > 0 ? 0 : null);
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            const pct = Math.min(
              100,
              Math.round((downloadedBytes / totalBytes) * 100),
            );
            setProgress(pct);
            toast.loading(`Downloading AlderPad v${update.version} (${pct}%)…`, {
              id: toastId,
            });
          }
        } else if (event.event === "Finished") {
          setProgress(100);
          setStatus("installing");
          toast.loading("Installing update & restarting…", { id: toastId });
        }
      });

      toast.dismiss(toastId);
      await relaunch();
    } catch (err) {
      console.error("In-app update install failed:", err);
      const message =
        err instanceof Error ? err.message : "Automatic install unavailable";
      setFallbackDownloadOnly(true);
      setStatus("available");
      setProgress(null);
      setError(message);

      toast.error(
        `Couldn't auto-install v${update.version} for this package format.`,
        {
          id: toastId,
          duration: 10000,
          action: {
            label: "Download",
            onClick: () => {
              void openReleasePage();
            },
          },
        },
      );
    } finally {
      busyRef.current = false;
    }
  }, [openReleasePage]);

  const checkForUpdates = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (busyRef.current) return;

      busyRef.current = true;
      setStatus("checking");
      setError(null);

      try {
        const update = await check();
        if (update) {
          releasePendingUpdate();
          pendingUpdateRef.current = update;
          setFallbackDownloadOnly(!selfUpdateSupportedRef.current);
          setUpdateInfo({
            version: update.version,
            currentVersion: update.currentVersion,
            body: update.body,
            date: update.date,
          });
          setStatus("available");

          // Manual check re-surfaces the sidebar badge if previously dismissed
          if (!silent) {
            setDismissedVersionState(null);
            try {
              localStorage.removeItem(DISMISSED_VERSION_KEY);
            } catch {
              // ignore storage errors
            }
          }
        } else {
          releasePendingUpdate();
          setUpdateInfo(null);
          setStatus("up-to-date");
          if (!silent) {
            toast.success("AlderPad is up to date");
          }
        }
      } catch (err) {
        console.warn("Update check failed:", err);
        if (silent) {
          // Stay quiet when offline or before a release manifest exists
          setStatus("idle");
        } else {
          const message =
            err instanceof Error ? err.message : "Could not check for updates";
          setError(message);
          setStatus("error");
          toast.error("Could not check for updates. Try again later.");
        }
      } finally {
        busyRef.current = false;
      }
    },
    [installUpdate, releasePendingUpdate],
  );

  // Silent background check shortly after launch (never blocks startup)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void checkForUpdates({ silent: true });
    }, 4000);
    return () => {
      window.clearTimeout(timer);
      releasePendingUpdate();
    };
  }, [checkForUpdates, releasePendingUpdate]);

  const triggerUpdate = useCallback(async () => {
    if (fallbackDownloadOnly) {
      await openReleasePage();
    } else {
      await installUpdate();
    }
  }, [fallbackDownloadOnly, installUpdate, openReleasePage]);

  const isBannerDismissed = Boolean(
    updateInfo && dismissedVersion === updateInfo.version,
  );

  const value = useMemo<UpdateContextValue>(
    () => ({
      status,
      updateInfo,
      progress,
      error,
      fallbackDownloadOnly,
      hasAvailableUpdate:
        updateInfo !== null &&
        (status === "available" ||
          status === "downloading" ||
          status === "installing"),
      isBannerDismissed,
      checkForUpdates,
      installUpdate,
      triggerUpdate,
      dismissUpdateBanner,
      openReleasePage,
    }),
    [
      status,
      updateInfo,
      progress,
      error,
      fallbackDownloadOnly,
      isBannerDismissed,
      checkForUpdates,
      installUpdate,
      triggerUpdate,
      dismissUpdateBanner,
      openReleasePage,
    ],
  );

  return (
    <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>
  );
}

export function useUpdates(): UpdateContextValue {
  const ctx = useContext(UpdateContext);
  if (!ctx) {
    throw new Error("useUpdates must be used within UpdateProvider");
  }
  return ctx;
}
