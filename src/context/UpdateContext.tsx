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
import { flushAllEditors } from "../lib/utils";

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
const INITIAL_CHECK_DELAY_MS = 4_000;
const PERIODIC_CHECK_INTERVAL_MS = 30 * 60 * 1_000;
const FOCUS_CHECK_THROTTLE_MS = 5 * 60 * 1_000;

const UpdateContext = createContext<UpdateContextValue | null>(null);

function getErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === "string" && err.trim().length > 0) {
    return err.trim();
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  return fallback;
}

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
  const lastCheckedAtRef = useRef(0);
  const selfUpdatePromiseRef = useRef<Promise<boolean> | null>(null);

  const getSelfUpdateSupported = useCallback((): Promise<boolean> => {
    if (!selfUpdatePromiseRef.current) {
      selfUpdatePromiseRef.current = invoke<boolean>("can_self_update")
        .then((supported) => {
          if (!supported) {
            setFallbackDownloadOnly(true);
          }
          return supported;
        })
        .catch(() => true);
    }
    return selfUpdatePromiseRef.current;
  }, []);

  useEffect(() => {
    void getSelfUpdateSupported();
  }, [getSelfUpdateSupported]);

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
      toast.info("Opened GitHub Releases in your browser");
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not open releases page"));
    }
  }, []);

  const installUpdate = useCallback(async () => {
    if (busyRef.current) return;

    busyRef.current = true;
    let update = pendingUpdateRef.current;
    if (!update) {
      try {
        update = await check();
        if (update) {
          pendingUpdateRef.current = update;
          setUpdateInfo({
            version: update.version,
            currentVersion: update.currentVersion,
            body: update.body,
            date: update.date,
          });
        } else {
          setUpdateInfo(null);
          setStatus("up-to-date");
          toast.success("AlderPad is up to date");
          busyRef.current = false;
          return;
        }
      } catch (err) {
        const message = getErrorMessage(err, "Could not fetch update");
        setError(message);
        setStatus("error");
        toast.error(message);
        busyRef.current = false;
        return;
      }
    }

    setStatus("downloading");
    setProgress(0);
    setError(null);

    const toastId = "alderpad-update-progress";
    toast.loading(`Downloading AlderPad v${update.version}…`, { id: toastId });

    let totalBytes = 0;
    let downloadedBytes = 0;

    try {
      // Flush all pending/in-flight editor saves before downloading & installing
      // (on Windows, passive NSIS/MSI install terminates the app during downloadAndInstall)
      await flushAllEditors();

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

      // Flush again in case the user typed while the update was downloading
      await flushAllEditors();
      toast.dismiss(toastId);
      await relaunch();
    } catch (err) {
      console.error("In-app update install failed:", err);
      const message = getErrorMessage(err, "Automatic install unavailable");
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

      const hadPendingUpdate = pendingUpdateRef.current !== null;
      busyRef.current = true;
      lastCheckedAtRef.current = Date.now();
      if (!silent || !hadPendingUpdate) {
        setStatus("checking");
      }
      if (!silent) {
        setError(null);
      }

      try {
        const [update, selfUpdateSupported] = await Promise.all([
          check(),
          getSelfUpdateSupported(),
        ]);
        if (update) {
          releasePendingUpdate();
          pendingUpdateRef.current = update;
          setFallbackDownloadOnly((prev) => prev || !selfUpdateSupported);
          setUpdateInfo({
            version: update.version,
            currentVersion: update.currentVersion,
            body: update.body,
            date: update.date,
          });
          setStatus("available");
          setError(null);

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
          // Stay quiet when offline or before a release manifest exists,
          // and keep any already-detected update badge visible.
          if (!hadPendingUpdate) {
            setStatus("idle");
          }
        } else {
          const message = getErrorMessage(err, "Could not check for updates");
          setError(message);
          setStatus("error");
          toast.error("Could not check for updates. Try again later.");
        }
      } finally {
        busyRef.current = false;
      }
    },
    [getSelfUpdateSupported, releasePendingUpdate],
  );

  // Automatic silent update checks: shortly after launch, periodically while
  // open, and when returning to the window after a throttle cooldown.
  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void checkForUpdates({ silent: true });
    }, INITIAL_CHECK_DELAY_MS);

    const intervalId = window.setInterval(() => {
      void checkForUpdates({ silent: true });
    }, PERIODIC_CHECK_INTERVAL_MS);

    const checkOnReturn = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() - lastCheckedAtRef.current < FOCUS_CHECK_THROTTLE_MS) {
        return;
      }
      void checkForUpdates({ silent: true });
    };

    window.addEventListener("focus", checkOnReturn);
    document.addEventListener("visibilitychange", checkOnReturn);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      window.removeEventListener("focus", checkOnReturn);
      document.removeEventListener("visibilitychange", checkOnReturn);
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
