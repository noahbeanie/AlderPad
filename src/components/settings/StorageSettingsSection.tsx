import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { useNotes } from "../../context/NotesContext";
import * as notesService from "../../services/notes";
import type { TrashedNote, UnusedAsset } from "../../services/notes";
import {
  cleanTitle,
  formatCompactAge,
  getErrorMessage,
} from "../../lib/utils";
import {
  Button,
  Input,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui";
import { XIcon, TrashIcon, SpinnerIcon } from "../icons";
import type { Settings } from "../../types/note";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
  SettingsBadge,
  SettingsEmptyState,
} from "./SettingsPrimitives";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDeletedLabel(unixSeconds: number): string {
  const age = formatCompactAge(unixSeconds);
  if (!age) return "";
  return age === "now" ? "just now" : `${age} ago`;
}

export function StorageSettingsSection() {
  return (
    <div className="space-y-6">
      <SettingsHeader
        title="Storage"
        description="Manage deleted notes, clean up unused attachments, and exclude folders."
      />

      <SettingsSection title="Cleanup">
        <SettingsCard>
          <div className="px-4 py-3.5 space-y-3">
            <RecentlyDeletedSection />
          </div>
          <div className="px-4 py-3.5 space-y-3">
            <UnusedAssetsSection />
          </div>
        </SettingsCard>
      </SettingsSection>

      <IgnoredFoldersSection />
    </div>
  );
}

function RecentlyDeletedSection() {
  const { notesFolder, settingsRevision, restoreTrashedNote } = useNotes();
  const [items, setItems] = useState<TrashedNote[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TrashedNote | null>(null);
  const [emptyDialogOpen, setEmptyDialogOpen] = useState(false);
  const [isEmptying, setIsEmptying] = useState(false);

  const loadTrash = useCallback(async () => {
    if (!notesFolder) {
      setItems([]);
      return;
    }
    try {
      const list = await notesService.listTrashedNotes();
      setItems(list);
    } catch (error) {
      console.error("Failed to list trashed notes:", error);
      toast.error(getErrorMessage(error, "Failed to load recently deleted notes"));
      setItems([]);
    }
  }, [notesFolder]);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash, settingsRevision]);

  const handleRestore = async (item: TrashedNote) => {
    if (busyId !== null) return;
    setBusyId(item.trashId);
    try {
      // NotesContext.restoreTrashedNote already toasts on error and bumps settingsRevision
      await restoreTrashedNote(item.trashId);
    } catch (error) {
      console.error("Failed to restore note:", error);
    } finally {
      setBusyId(null);
    }
  };

  const handlePermanentDelete = async (item: TrashedNote) => {
    if (busyId !== null) return;
    setBusyId(item.trashId);
    try {
      await notesService.permanentlyDeleteTrashedNote(item.trashId);
      setDeleteTarget(null);
      await loadTrash();
      toast.success(`Permanently deleted "${cleanTitle(item.title)}"`);
    } catch (error) {
      console.error("Failed to permanently delete note:", error);
      toast.error(getErrorMessage(error, "Failed to delete note"));
    } finally {
      setBusyId(null);
    }
  };

  const handleEmptyTrash = async () => {
    setIsEmptying(true);
    try {
      const count = items?.length ?? 0;
      await notesService.emptyTrash();
      setEmptyDialogOpen(false);
      await loadTrash();
      toast.success(
        count === 1
          ? "Permanently deleted 1 note"
          : `Permanently deleted ${count} notes`,
      );
    } catch (error) {
      console.error("Failed to empty trash:", error);
      toast.error(getErrorMessage(error, "Failed to empty trash"));
    } finally {
      setIsEmptying(false);
    }
  };

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-text">
              Recently Deleted
            </span>
            {items !== null && items.length > 0 && (
              <SettingsBadge>{items.length}</SettingsBadge>
            )}
          </div>
          <p className="text-xs text-text-muted mt-0.5">
            Deleted notes stay in{" "}
            <code className="font-mono text-text/90">.trash/</code> until
            restored or emptied.
          </p>
        </div>

        {items !== null && items.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busyId !== null || isEmptying}
            onClick={() => setEmptyDialogOpen(true)}
            className="gap-1.5 text-danger hover:text-danger hover:bg-danger/10 shrink-0"
          >
            <TrashIcon className="w-3.5 h-3.5 stroke-[1.6]" />
            Empty Trash
          </Button>
        )}
      </div>

      {items === null ? (
        <div className="flex items-center gap-2 text-xs text-text-muted py-1">
          <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
          <span>Loading…</span>
        </div>
      ) : items.length === 0 ? (
        <SettingsEmptyState>Trash is empty.</SettingsEmptyState>
      ) : (
        <div className="rounded-lg border border-border bg-bg divide-y divide-border max-h-64 overflow-y-auto">
          {items.map((item) => {
            const lastSlash = item.originalId.lastIndexOf("/");
            const folder =
              lastSlash > 0
                ? item.originalId.slice(0, lastSlash).replace(/\//g, " / ")
                : null;
            const isRowLocked = busyId !== null || isEmptying;
            return (
              <div
                key={item.trashId}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-text truncate">
                    {cleanTitle(item.title)}
                  </p>
                  <p className="text-xs text-text-muted truncate">
                    {folder ? `${folder} · ` : ""}
                    Deleted {formatDeletedLabel(item.deletedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={isRowLocked}
                    onClick={() => handleRestore(item)}
                  >
                    Restore
                  </Button>
                  <button
                    type="button"
                    disabled={isRowLocked}
                    onClick={() => setDeleteTarget(item)}
                    title="Delete permanently"
                    aria-label={`Permanently delete ${cleanTitle(item.title)}`}
                    className="p-1.5 rounded-md text-text-muted hover:text-danger hover:bg-danger/10 transition-colors cursor-pointer disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-danger/50"
                  >
                    <TrashIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Confirm single-note permanent delete */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete note permanently?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{deleteTarget ? cleanTitle(deleteTarget.title) : ""}&rdquo;
              will be permanently removed from <code>.trash/</code>. This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busyId !== null}
              onClick={(e) => {
                e.preventDefault();
                if (deleteTarget) void handlePermanentDelete(deleteTarget);
              }}
            >
              {busyId !== null ? "Deleting…" : "Delete Permanently"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm empty trash */}
      <AlertDialog open={emptyDialogOpen} onOpenChange={setEmptyDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Empty Trash?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete {items?.length ?? 0}{" "}
              {items?.length === 1 ? "note" : "notes"} from <code>.trash/</code>
              . This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isEmptying}
              onClick={(e) => {
                e.preventDefault();
                void handleEmptyTrash();
              }}
            >
              {isEmptying ? "Emptying…" : "Empty Trash"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function UnusedAssetsSection() {
  const { notesFolder } = useNotes();
  const [unused, setUnused] = useState<UnusedAsset[] | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    setUnused(null);
  }, [notesFolder]);

  const handleScan = async () => {
    if (!notesFolder) return;
    setIsScanning(true);
    try {
      const results = await notesService.listUnusedAssets();
      setUnused(results);
    } catch (error) {
      console.error("Failed to scan unused attachments:", error);
      toast.error(
        getErrorMessage(error, "Failed to scan unused attachments"),
      );
    } finally {
      setIsScanning(false);
    }
  };

  const handleCleanup = async () => {
    if (!unused || unused.length === 0) return;
    setIsCleaning(true);
    try {
      const res = await notesService.cleanupUnusedAssets(
        unused.map((a) => a.relativePath),
      );
      setConfirmOpen(false);
      setUnused([]);
      toast.success(
        `Removed ${res.deletedCount} unused ${res.deletedCount === 1 ? "file" : "files"} (${formatBytes(res.freedBytes)} freed)`,
      );
    } catch (error) {
      console.error("Failed to clean up unused attachments:", error);
      toast.error(
        getErrorMessage(error, "Failed to clean up unused attachments"),
      );
    } finally {
      setIsCleaning(false);
    }
  };

  const totalBytes = (unused || []).reduce((acc, a) => acc + a.sizeBytes, 0);

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-text">
              Unused Attachments
            </span>
            {unused !== null && unused.length > 0 && (
              <SettingsBadge>{unused.length}</SettingsBadge>
            )}
          </div>
          <p className="text-xs text-text-muted mt-0.5">
            Find images or files in{" "}
            <code className="font-mono text-text/90">assets/</code> not linked
            by any note, template, or trashed note.
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {unused !== null && unused.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={isCleaning || isScanning}
              onClick={() => setConfirmOpen(true)}
              className="gap-1.5 text-danger hover:text-danger hover:bg-danger/10"
            >
              <TrashIcon className="w-3.5 h-3.5 stroke-[1.6]" />
              Clean Up ({formatBytes(totalBytes)})
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={!notesFolder || isScanning || isCleaning}
            onClick={() => void handleScan()}
            className="gap-1.5"
          >
            {isScanning && <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />}
            {isScanning
              ? "Scanning…"
              : unused === null
                ? "Scan"
                : "Scan Again"}
          </Button>
        </div>
      </div>

      {unused !== null && unused.length === 0 && (
        <SettingsEmptyState>
          No unused files found in <code className="font-mono">assets/</code>.
        </SettingsEmptyState>
      )}

      {unused !== null && unused.length > 0 && (
        <div className="rounded-lg border border-border bg-bg divide-y divide-border max-h-56 overflow-y-auto">
          {unused.map((asset) => (
            <div
              key={asset.relativePath}
              className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
            >
              <span
                className="font-mono text-text truncate"
                title={asset.relativePath}
              >
                {asset.name}
              </span>
              <span className="text-text-muted shrink-0 tabular-nums">
                {formatBytes(asset.sizeBytes)}
              </span>
            </div>
          ))}
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete unused attachments?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete {unused?.length ?? 0} unreferenced{" "}
              {unused?.length === 1 ? "file" : "files"} (
              {formatBytes(totalBytes)}) from <code>assets/</code>. Files used
              by templates or recently deleted notes in <code>.trash/</code> are
              already excluded.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isCleaning}
              onClick={(e) => {
                e.preventDefault();
                void handleCleanup();
              }}
            >
              {isCleaning ? "Deleting…" : "Delete Unused Files"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function IgnoredFoldersSection() {
  const [patterns, setPatterns] = useState<string[] | null>(null);
  const [defaults, setDefaults] = useState<string[]>([]);
  const [newPattern, setNewPattern] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const { notesFolder, refreshNotes } = useNotes();

  useEffect(() => {
    if (!notesFolder) {
      setPatterns([]);
      return;
    }
    setPatterns(null);
    Promise.all([
      invoke<Settings>("get_settings"),
      invoke<string[]>("get_default_ignored_patterns"),
    ])
      .then(([settings, defaultPatterns]) => {
        setDefaults(defaultPatterns);
        setPatterns(settings.ignoredPatterns ?? defaultPatterns);
      })
      .catch((error) => {
        console.error("Failed to load ignored patterns:", error);
        setPatterns([]);
      });
  }, [notesFolder]);

  const save = async (updated: string[] | null, successMessage: string) => {
    if (!notesFolder) return;
    setIsSaving(true);
    try {
      const settings = await invoke<Settings>("get_settings");
      await invoke("update_settings", {
        newSettings: {
          ...settings,
          ignoredPatterns: updated ?? undefined,
        },
      });
      setPatterns(updated ?? defaults);
      refreshNotes();
      try {
        await invoke("rebuild_search_index");
        toast.success(successMessage);
      } catch {
        toast.error(
          "Saved, but search index rebuild failed — results may be stale",
        );
      }
    } catch (error) {
      toast.error(getErrorMessage(error, "Failed to save ignored folders"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleAdd = () => {
    const trimmed = newPattern.trim();
    if (!trimmed || !patterns || !notesFolder) return;
    if (/[/\\]/.test(trimmed)) {
      toast.error("Ignore patterns must be single directory names (no paths)");
      return;
    }
    if (patterns.includes(trimmed)) {
      toast.error("Already in the list");
      return;
    }
    setNewPattern("");
    void save([...patterns, trimmed], `Ignoring "${trimmed}"`);
  };

  const handleRemove = (pattern: string) => {
    if (!patterns || !notesFolder) return;
    void save(
      patterns.filter((p) => p !== pattern),
      `Removed "${pattern}" from ignored folders`,
    );
  };

  const isDefault =
    patterns !== null &&
    patterns.length === defaults.length &&
    defaults.every((d) => patterns.includes(d));

  return (
    <SettingsSection
      title="Ignored Folders"
      description="Skip directories with these names when loading notes or searching."
      action={
        !isDefault && patterns !== null && notesFolder ? (
          <button
            type="button"
            onClick={() => void save(null, "Ignored folders reset to defaults")}
            disabled={isSaving}
            className="text-xs text-text-muted hover:text-text cursor-pointer font-medium transition-colors rounded px-1 py-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            Reset to defaults
          </button>
        ) : undefined
      }
    >
      <SettingsCard>
        <div className="px-4 py-3.5 space-y-3">
          {patterns === null ? (
            <div className="flex items-center gap-2 text-xs text-text-muted py-1">
              <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
              <span>Loading…</span>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {patterns.map((pattern) => (
                  <span
                    key={pattern}
                    className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.75 rounded-md bg-bg border border-border text-2xs font-mono text-text"
                  >
                    {pattern}
                    <button
                      type="button"
                      aria-label={`Remove ${pattern}`}
                      onClick={() => handleRemove(pattern)}
                      disabled={isSaving || !notesFolder}
                      className="p-0.5 rounded hover:bg-danger/10 text-text-muted hover:text-danger cursor-pointer transition-colors disabled:opacity-40 focus:outline-none focus-visible:ring-1 focus-visible:ring-danger/50"
                    >
                      <XIcon className="w-3 h-3 stroke-[1.7]" />
                    </button>
                  </span>
                ))}
                {patterns.length === 0 && (
                  <SettingsEmptyState className="w-full">
                    No ignored folders — every subdirectory is included.
                  </SettingsEmptyState>
                )}
              </div>

              <div className="flex gap-2">
                <Input
                  type="text"
                  value={newPattern}
                  onChange={(e) => setNewPattern(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAdd();
                    }
                  }}
                  placeholder="Add folder name (e.g. build)…"
                  className="flex-1 h-9 bg-bg"
                  disabled={isSaving || !notesFolder}
                />
                <Button
                  onClick={handleAdd}
                  variant="outline"
                  size="sm"
                  className="h-9 px-3.5"
                  disabled={isSaving || !notesFolder || !newPattern.trim()}
                >
                  {isSaving ? (
                    <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    "Add"
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}
