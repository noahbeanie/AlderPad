import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { useNotes } from "../../context/NotesContext";
import { useTheme } from "../../context/ThemeContext";
import * as notesService from "../../services/notes";
import type { TrashedNote, UnusedAsset } from "../../services/notes";
import { cleanTitle } from "../../lib/utils";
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
import {
  FolderIcon,
  FoldersIcon,
  ChevronRightIcon,
  XIcon,
  NoteIcon,
  TrashIcon,
  SpinnerIcon,
  ExternalLinkIcon,
} from "../icons";
import { loadAllTemplates, type NoteTemplate } from "../../lib/templates";
import type { Settings } from "../../types/note";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
  SettingsRow,
  ToggleSwitch,
} from "./SettingsPrimitives";

const NOTE_NAME_TAGS = [
  { tag: "{date}", sample: "2026-02-15" },
  { tag: "{time}", sample: "14-30-45" },
  { tag: "{year}", sample: "2026" },
  { tag: "{month}", sample: "02" },
  { tag: "{day}", sample: "15" },
  { tag: "{monthName}", sample: "February" },
  { tag: "{monthShort}", sample: "Feb" },
  { tag: "{weekday}", sample: "Sunday" },
  { tag: "{weekdayShort}", sample: "Sun" },
  { tag: "{dayOrdinal}", sample: "15th" },
  { tag: "{counter}", sample: "1, 2, 3" },
  { tag: "{timestamp}", sample: "1739586000" },
];

export function GeneralSettingsSection({
  onOpenTemplates,
}: {
  onOpenTemplates?: () => void;
}) {
  const { notesFolder, setNotesFolder } = useNotes();
  const { reloadSettings } = useTheme();

  const [noteTemplate, setNoteTemplate] = useState<string>("Untitled");
  const [previewNoteName, setPreviewNoteName] = useState<string>("Untitled");

  useEffect(() => {
    const loadTemplate = async () => {
      try {
        const settings = await invoke<Settings>("get_settings");
        const template = settings.defaultNoteName || "Untitled";
        setNoteTemplate(template);

        const preview = await invoke<string>("preview_note_name", { template });
        setPreviewNoteName(preview);
      } catch (error) {
        console.error("Failed to load template:", error);
      }
    };
    loadTemplate();
  }, [notesFolder]);

  useEffect(() => {
    const updatePreview = async () => {
      try {
        const preview = await invoke<string>("preview_note_name", {
          template: noteTemplate,
        });
        setPreviewNoteName(preview);
      } catch {
        setPreviewNoteName("Invalid template");
      }
    };

    const timer = setTimeout(updatePreview, 250);
    return () => clearTimeout(timer);
  }, [noteTemplate]);

  const saveDefaultNoteName = async (value: string) => {
    try {
      const settings = await invoke<Settings>("get_settings");
      await invoke("update_settings", {
        newSettings: {
          ...settings,
          defaultNoteName: value || undefined,
        },
      });
      toast.success("Default note name saved");
    } catch (error) {
      console.error("Failed to save default name:", error);
      toast.error("Failed to save default name");
    }
  };

  const handleInsertTag = (tag: string) => {
    const base = noteTemplate === "Untitled" ? "" : noteTemplate;
    const sep = base && !base.endsWith("-") && !base.endsWith(" ") ? " " : "";
    const next = `${base}${sep}${tag}`;
    setNoteTemplate(next);
    void saveDefaultNoteName(next);
  };

  const handleChangeFolder = async () => {
    try {
      const selected = await invoke<string | null>("open_folder_dialog", {
        defaultPath: notesFolder || null,
      });

      if (selected) {
        await setNotesFolder(selected);
        await reloadSettings();
      }
    } catch (err) {
      console.error("Failed to select folder:", err);
      toast.error("Failed to select folder");
    }
  };

  const handleOpenFolder = async () => {
    if (!notesFolder) return;
    try {
      await invoke("open_in_file_manager", { path: notesFolder });
    } catch (err) {
      console.error("Failed to open folder:", err);
      toast.error("Failed to open folder");
    }
  };

  return (
    <div className="space-y-7">
      <SettingsHeader
        title="Folder"
        description="Storage location, sidebar organization, templates, and cleanup."
      />

      {/* Storage & Sidebar */}
      <SettingsSection title="Storage">
        <SettingsCard>
          <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-bg-muted border border-border/70 flex items-center justify-center shrink-0">
                <FolderIcon className="w-4.5 h-4.5 stroke-[1.6] text-accent" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-text">
                  Notes Folder
                </div>
                <p
                  className="text-xs font-mono text-text-muted truncate mt-0.5"
                  title={notesFolder || undefined}
                >
                  {notesFolder || "Not set"}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {notesFolder && (
                <Button
                  onClick={handleOpenFolder}
                  variant="ghost"
                  size="sm"
                  className="gap-1.5"
                >
                  <ExternalLinkIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                  Open
                </Button>
              )}
              <Button
                onClick={handleChangeFolder}
                variant="outline"
                size="sm"
                className="gap-1.5"
              >
                <FoldersIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                Change
              </Button>
            </div>
          </div>

          <SettingsRow
            title="Nested Folders"
            description="Organize notes into folders in the sidebar, or turn off for a single flat list."
          >
            <FoldersToggle />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      {/* Notes & Templates */}
      <SettingsSection title="Notes & Templates">
        <SettingsCard>
          <div className="px-4 py-3.5 space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-text">
                  Default Note Name
                </div>
                <p className="text-xs text-text-muted mt-0.5">
                  Starting title used when creating a new note.
                </p>
              </div>
              <span className="text-[11px] font-mono text-text-muted bg-bg-muted px-2 py-0.5 rounded-md border border-border/60 shrink-0 max-w-48 truncate">
                {previewNoteName}
              </span>
            </div>

            <Input
              type="text"
              value={noteTemplate}
              onChange={(e) => setNoteTemplate(e.target.value)}
              onBlur={() => void saveDefaultNoteName(noteTemplate)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void saveDefaultNoteName(noteTemplate);
                  e.currentTarget.blur();
                }
              }}
              placeholder="Untitled"
              className="h-9 bg-bg"
            />

            <details className="text-xs">
              <summary className="cursor-pointer text-text-muted hover:text-text select-none inline-flex items-center gap-1 font-medium">
                <ChevronRightIcon className="w-3.5 h-3.5 stroke-2 transition-transform [[open]>&]:rotate-90" />
                Date &amp; time variables
              </summary>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {NOTE_NAME_TAGS.map(({ tag, sample }) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => handleInsertTag(tag)}
                    title={`Insert ${tag} (e.g. ${sample})`}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-border/75 bg-bg hover:bg-bg-muted hover:border-border text-[11px] transition-colors cursor-pointer"
                  >
                    <code className="font-mono text-text">{tag}</code>
                    <span className="text-text-muted/80">{sample}</span>
                  </button>
                ))}
              </div>
            </details>
          </div>

          <div className="px-4 py-3.5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium text-text">Templates</div>
                <p className="text-xs text-text-muted mt-0.5">
                  Plain <code className="font-mono">.md</code> files in{" "}
                  <code className="font-mono">templates/</code> with{" "}
                  <code className="font-mono">{"{{date}}"}</code> and{" "}
                  <code className="font-mono">{"{{time}}"}</code> support.
                </p>
              </div>
              <TemplatesActions
                notesFolder={notesFolder}
                onOpenTemplates={onOpenTemplates}
              />
            </div>
            <TemplatesList notesFolder={notesFolder} />
          </div>
        </SettingsCard>
      </SettingsSection>

      {/* Maintenance */}
      <SettingsSection title="Maintenance">
        <SettingsCard>
          <div className="px-4 py-3.5 space-y-3">
            <RecentlyDeletedSection />
          </div>
          <div className="px-4 py-3.5 space-y-3">
            <UnusedAssetsSection />
          </div>
        </SettingsCard>
      </SettingsSection>

      {/* Ignored Folders */}
      <IgnoredFoldersSection />
    </div>
  );
}

function TemplatesActions({
  notesFolder,
  onOpenTemplates,
}: {
  notesFolder: string | null;
  onOpenTemplates?: () => void;
}) {
  const handleOpenTemplatesFolder = async () => {
    if (!notesFolder) return;
    try {
      await invoke("open_templates_folder");
    } catch (error) {
      console.error("Failed to open templates folder:", error);
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to open templates folder",
      );
    }
  };

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      <Button
        onClick={handleOpenTemplatesFolder}
        variant="ghost"
        size="sm"
        disabled={!notesFolder}
        className="gap-1.5"
      >
        <ExternalLinkIcon className="w-3.5 h-3.5 stroke-[1.7]" />
        Open Folder
      </Button>
      {onOpenTemplates && (
        <Button
          onClick={onOpenTemplates}
          variant="outline"
          size="sm"
          disabled={!notesFolder}
        >
          Manage
        </Button>
      )}
    </div>
  );
}

function TemplatesList({ notesFolder }: { notesFolder: string | null }) {
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);

  useEffect(() => {
    loadAllTemplates().then(setTemplates);
  }, [notesFolder]);

  if (templates.length === 0) {
    return (
      <p className="text-xs text-text-muted">No templates in templates/ yet.</p>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {templates.map((tpl) => (
        <span
          key={tpl.id}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-bg border border-border/75 text-xs text-text"
        >
          <NoteIcon className="w-3.5 h-3.5 stroke-[1.5] text-text-muted" />
          <span>{tpl.name}</span>
        </span>
      ))}
    </div>
  );
}

function formatDeletedAt(unixSeconds: number): string {
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - unixSeconds);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(unixSeconds * 1000).toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
}

function RecentlyDeletedSection() {
  const { notesFolder, settingsRevision, restoreTrashedNote } = useNotes();
  const [items, setItems] = useState<TrashedNote[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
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
      setItems([]);
    }
  }, [notesFolder]);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash, settingsRevision]);

  const handleRestore = async (item: TrashedNote) => {
    setBusyId(item.trashId);
    try {
      await restoreTrashedNote(item.trashId);
      await loadTrash();
    } catch (error) {
      console.error("Failed to restore note:", error);
      toast.error(
        error instanceof Error ? error.message : "Failed to restore note",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handlePermanentDelete = async (item: TrashedNote) => {
    setBusyId(item.trashId);
    try {
      await notesService.permanentlyDeleteTrashedNote(item.trashId);
      await loadTrash();
      toast.success(`Permanently deleted "${cleanTitle(item.title)}"`);
    } catch (error) {
      console.error("Failed to permanently delete note:", error);
      toast.error(
        error instanceof Error ? error.message : "Failed to delete note",
      );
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
      toast.error(
        error instanceof Error ? error.message : "Failed to empty trash",
      );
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
              <span className="text-[11px] font-medium px-1.5 py-0.25 rounded-full bg-bg-muted text-text-muted tabular-nums">
                {items.length}
              </span>
            )}
          </div>
          <p className="text-xs text-text-muted mt-0.5">
            Deleted notes stay in <code className="font-mono">.trash/</code>{" "}
            until restored or emptied.
          </p>
        </div>

        {items !== null && items.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setEmptyDialogOpen(true)}
            className="gap-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/10 shrink-0"
          >
            <TrashIcon className="w-3.5 h-3.5 stroke-[1.6]" />
            Empty Trash
          </Button>
        )}
      </div>

      {items === null ? (
        <p className="text-xs text-text-muted">Loading…</p>
      ) : items.length === 0 ? (
        <div className="px-3 py-2.5 rounded-lg border border-border/60 bg-bg/60 text-xs text-text-muted">
          Trash is empty.
        </div>
      ) : (
        <div className="rounded-lg border border-border/80 bg-bg divide-y divide-border/60 max-h-56 overflow-y-auto">
          {items.map((item) => {
            const lastSlash = item.originalId.lastIndexOf("/");
            const folder =
              lastSlash > 0
                ? item.originalId.slice(0, lastSlash).replace(/\//g, " / ")
                : null;
            const isBusy = busyId === item.trashId;
            return (
              <div
                key={item.trashId}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-text truncate">
                    {cleanTitle(item.title)}
                  </p>
                  <p className="text-xs text-text-muted truncate">
                    {folder ? `${folder} · ` : ""}
                    Deleted {formatDeletedAt(item.deletedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={isBusy}
                    onClick={() => handleRestore(item)}
                  >
                    Restore
                  </Button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handlePermanentDelete(item)}
                    title="Delete permanently"
                    aria-label={`Permanently delete ${cleanTitle(item.title)}`}
                    className="p-1.5 rounded-md text-text-muted hover:text-red-500 hover:bg-bg-muted transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <XIcon className="w-3.5 h-3.5 stroke-[1.8]" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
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
      toast.error("Failed to scan unused attachments");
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
      toast.error("Failed to clean up unused attachments");
    } finally {
      setIsCleaning(false);
    }
  };

  const totalBytes = (unused || []).reduce((acc, a) => acc + a.sizeBytes, 0);

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="text-sm font-medium text-text">
            Unused Attachments
          </div>
          <p className="text-xs text-text-muted mt-0.5">
            Find images or files in <code className="font-mono">assets/</code>{" "}
            not linked by any note, template, or trashed note.
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {unused !== null && unused.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={isCleaning}
              onClick={() => setConfirmOpen(true)}
              className="gap-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/10"
            >
              <TrashIcon className="w-3.5 h-3.5 stroke-[1.6]" />
              Clean Up ({formatBytes(totalBytes)})
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={!notesFolder || isScanning}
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
        <div className="px-3 py-2.5 rounded-lg border border-border/60 bg-bg/60 text-xs text-text-muted">
          No unused files found in <code className="font-mono">assets/</code>.
        </div>
      )}

      {unused !== null && unused.length > 0 && (
        <div className="rounded-lg border border-border/80 bg-bg divide-y divide-border/60 max-h-48 overflow-y-auto">
          {unused.map((asset) => (
            <div
              key={asset.relativePath}
              className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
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

function FoldersToggle() {
  const { notesFolder } = useNotes();
  const [foldersEnabled, setFoldersEnabled] = useState<boolean | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  useEffect(() => {
    invoke<Settings>("get_settings")
      .then((s) => {
        setFoldersEnabled(s.foldersEnabled !== false);
      })
      .catch((error) => {
        console.error("Failed to load folder setting:", error);
        setFoldersEnabled(true);
      });
  }, [notesFolder]);

  const handleToggle = async (enabled: boolean) => {
    if (isUpdating) return;
    setIsUpdating(true);
    try {
      const settings = await invoke<Settings>("get_settings");
      await invoke("update_settings", {
        newSettings: { ...settings, foldersEnabled: enabled },
      });
      setFoldersEnabled(enabled);
    } catch {
      toast.error("Failed to update folder setting");
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <ToggleSwitch
      checked={foldersEnabled !== false}
      onChange={(next) => void handleToggle(next)}
      disabled={foldersEnabled === null || isUpdating}
      ariaLabel="Enable nested folders"
    />
  );
}

function IgnoredFoldersSection() {
  const [patterns, setPatterns] = useState<string[] | null>(null);
  const [defaults, setDefaults] = useState<string[]>([]);
  const [newPattern, setNewPattern] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const { notesFolder, refreshNotes } = useNotes();

  useEffect(() => {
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

  const save = async (updated: string[] | null) => {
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
      } catch {
        toast.error(
          "Search index rebuild failed — search results may be stale",
        );
      }
    } catch {
      toast.error("Failed to save ignored folders");
    } finally {
      setIsSaving(false);
    }
  };

  const handleAdd = () => {
    const trimmed = newPattern.trim();
    if (!trimmed || !patterns) return;
    if (/[/\\]/.test(trimmed)) {
      toast.error("Ignore patterns must be single directory names (no paths)");
      return;
    }
    if (patterns.includes(trimmed)) {
      toast.error("Already in the list");
      return;
    }
    setNewPattern("");
    void save([...patterns, trimmed]);
  };

  const handleRemove = (pattern: string) => {
    if (!patterns) return;
    void save(patterns.filter((p) => p !== pattern));
  };

  const isDefault =
    patterns !== null &&
    patterns.length === defaults.length &&
    patterns.every((p, i) => p === defaults[i]);

  return (
    <SettingsSection
      title="Ignored Folders"
      action={
        !isDefault && patterns !== null ? (
          <button
            type="button"
            onClick={() => void save(null)}
            disabled={isSaving}
            className="text-xs text-text-muted hover:text-text cursor-pointer font-medium transition-colors"
          >
            Reset to defaults
          </button>
        ) : undefined
      }
    >
      <SettingsCard>
        <div className="px-4 py-3.5 space-y-3">
          <p className="text-xs text-text-muted">
            Skip directories with these names when loading notes or searching.
          </p>

          {patterns === null ? (
            <div className="text-xs text-text-muted py-1">Loading…</div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {patterns.map((pattern) => (
                  <span
                    key={pattern}
                    className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.75 rounded-md bg-bg border border-border/75 text-2xs font-mono text-text"
                  >
                    {pattern}
                    <button
                      type="button"
                      aria-label={`Remove ${pattern}`}
                      onClick={() => handleRemove(pattern)}
                      disabled={isSaving}
                      className="p-0.5 rounded hover:bg-bg-muted text-text-muted hover:text-text cursor-pointer transition-colors"
                    >
                      <XIcon className="w-3 h-3 stroke-[1.7]" />
                    </button>
                  </span>
                ))}
                {patterns.length === 0 && (
                  <span className="text-xs text-text-muted">
                    No ignored folders — every subdirectory is included.
                  </span>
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
                  disabled={isSaving}
                />
                <Button
                  onClick={handleAdd}
                  variant="outline"
                  size="sm"
                  className="h-9 px-3.5"
                  disabled={isSaving || !newPattern.trim()}
                >
                  Add
                </Button>
              </div>
            </>
          )}
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}
