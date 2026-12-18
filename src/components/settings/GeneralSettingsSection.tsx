import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { useNotes } from "../../context/NotesContext";
import { useTheme } from "../../context/ThemeContext";
import { getErrorMessage } from "../../lib/utils";
import { Button, Input } from "../ui";
import {
  FolderIcon,
  FoldersIcon,
  ChevronRightIcon,
  NoteIcon,
  ExternalLinkIcon,
} from "../icons";
import { loadAllTemplates, type NoteTemplate } from "../../lib/templates";
import type { Settings } from "../../types/note";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SettingsEmptyState,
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
  const savedTemplateRef = useRef<string>("Untitled");
  const skipBlurSaveRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [previewNoteName, setPreviewNoteName] = useState<string>("Untitled");
  const [isChangingFolder, setIsChangingFolder] = useState(false);
  const changingFolderRef = useRef(false);

  useEffect(() => {
    const loadTemplate = async () => {
      if (!notesFolder) {
        setNoteTemplate("Untitled");
        savedTemplateRef.current = "Untitled";
        setPreviewNoteName("Untitled");
        return;
      }
      try {
        const settings = await invoke<Settings>("get_settings");
        const template = settings.defaultNoteName || "Untitled";
        setNoteTemplate(template);
        savedTemplateRef.current = template;

        const preview = await invoke<string>("preview_note_name", { template });
        setPreviewNoteName(preview);
      } catch (error) {
        console.error("Failed to load template:", error);
      }
    };
    void loadTemplate();
  }, [notesFolder]);

  useEffect(() => {
    if (!notesFolder) return;
    const updatePreview = async () => {
      try {
        const preview = await invoke<string>("preview_note_name", {
          template: noteTemplate,
        });
        setPreviewNoteName(preview);
      } catch {
        setPreviewNoteName("Invalid pattern");
      }
    };

    const timer = setTimeout(updatePreview, 250);
    return () => clearTimeout(timer);
  }, [noteTemplate, notesFolder]);

  const saveDefaultNoteName = async (value: string) => {
    if (!notesFolder) return;
    const normalized = value.trim() || "Untitled";
    if (normalized === savedTemplateRef.current) {
      if (value !== normalized) setNoteTemplate(normalized);
      return;
    }
    try {
      const settings = await invoke<Settings>("get_settings");
      await invoke("update_settings", {
        newSettings: {
          ...settings,
          defaultNoteName: normalized === "Untitled" ? undefined : normalized,
        },
      });
      savedTemplateRef.current = normalized;
      setNoteTemplate(normalized);
      toast.success("Default note name saved");
    } catch (error) {
      console.error("Failed to save default name:", error);
      toast.error(getErrorMessage(error, "Failed to save default name"));
    }
  };

  const handleInsertTag = (tag: string) => {
    if (!notesFolder) return;
    const el = inputRef.current;
    if (noteTemplate === "Untitled") {
      setNoteTemplate(tag);
      requestAnimationFrame(() => {
        el?.focus();
        el?.setSelectionRange(tag.length, tag.length);
      });
      return;
    }

    const start = el?.selectionStart ?? noteTemplate.length;
    const end = el?.selectionEnd ?? noteTemplate.length;
    const before = noteTemplate.slice(0, start);
    const after = noteTemplate.slice(end);
    const needLeadingSpace =
      before.length > 0 && !before.endsWith(" ") && !before.endsWith("-");
    const needTrailingSpace =
      after.length > 0 && !after.startsWith(" ") && !after.startsWith("-");
    const inserted = `${needLeadingSpace ? " " : ""}${tag}${needTrailingSpace ? " " : ""}`;
    const next = `${before}${inserted}${after}`;
    const caret = before.length + inserted.length;
    setNoteTemplate(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };

  const handleChangeFolder = async () => {
    if (changingFolderRef.current) return;
    changingFolderRef.current = true;
    setIsChangingFolder(true);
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
      toast.error(getErrorMessage(err, "Failed to select folder"));
    } finally {
      changingFolderRef.current = false;
      setIsChangingFolder(false);
    }
  };

  const handleOpenFolder = async () => {
    if (!notesFolder) return;
    try {
      await invoke("open_in_file_manager", { path: notesFolder });
    } catch (err) {
      console.error("Failed to open folder:", err);
      toast.error(getErrorMessage(err, "Failed to open folder"));
    }
  };

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="General"
        description="Notes folder, sidebar organization, default naming, and templates."
      />

      {/* Library & Sidebar */}
      <SettingsSection title="Library">
        <SettingsCard>
          <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-bg border border-border flex items-center justify-center shrink-0">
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
                  {notesFolder || "No folder selected"}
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
                disabled={isChangingFolder}
                variant="outline"
                size="sm"
                className="gap-1.5"
              >
                <FoldersIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                {notesFolder ? "Change" : "Choose Folder"}
              </Button>
            </div>
          </div>

          <SettingsRow
            title="Nested Folders"
            description="Organize notes into folders in the sidebar, or turn off for a single flat list."
            htmlFor="nested-folders-toggle"
          >
            <FoldersToggle id="nested-folders-toggle" />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      {/* Notes & Templates */}
      <SettingsSection title="Notes & Templates">
        <SettingsCard>
          <div className="px-4 py-3.5 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <label
                  htmlFor="default-note-name-input"
                  className="block text-sm font-medium text-text"
                >
                  Default Note Name
                </label>
                <p className="text-xs text-text-muted mt-0.5">
                  Starting title used when creating a new note.
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 text-[11px] text-text-muted bg-bg px-2.5 py-1 rounded-md border border-border shrink-0 max-w-60">
                <span className="text-text-muted shrink-0">Preview:</span>
                <span className="font-mono text-text truncate">
                  {previewNoteName}
                </span>
              </div>
            </div>

            <Input
              id="default-note-name-input"
              ref={inputRef}
              type="text"
              value={noteTemplate}
              disabled={!notesFolder}
              onChange={(e) => setNoteTemplate(e.target.value)}
              onBlur={() => {
                if (skipBlurSaveRef.current) {
                  skipBlurSaveRef.current = false;
                  return;
                }
                void saveDefaultNoteName(noteTemplate);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  skipBlurSaveRef.current = true;
                  setNoteTemplate(savedTemplateRef.current);
                  e.currentTarget.blur();
                }
              }}
              placeholder="Untitled"
              className="h-9 bg-bg"
            />

            <details className="text-xs group/vars">
              <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer text-text-muted hover:text-text select-none inline-flex items-center gap-1 font-medium py-0.5 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
                <ChevronRightIcon className="w-3.5 h-3.5 stroke-2 transition-transform group-open/vars:rotate-90" />
                Date &amp; time variables
              </summary>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {NOTE_NAME_TAGS.map(({ tag, sample }) => (
                  <button
                    key={tag}
                    type="button"
                    disabled={!notesFolder}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleInsertTag(tag)}
                    title={`Insert ${tag} (e.g. ${sample})`}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-border bg-bg hover:border-accent/50 hover:bg-accent/6 text-[11px] transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    <span className="text-accent font-medium">+</span>
                    <code className="font-mono text-text">{tag}</code>
                    <span className="text-text-muted">{sample}</span>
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
                  Reusable note files in{" "}
                  <code className="font-mono text-text/90">templates/</code>{" "}
                  with{" "}
                  <code className="font-mono text-text/90">{"{{date}}"}</code>{" "}
                  and{" "}
                  <code className="font-mono text-text/90">{"{{time}}"}</code>{" "}
                  placeholders.
                </p>
              </div>
              <TemplatesActions
                notesFolder={notesFolder}
                onOpenTemplates={onOpenTemplates}
              />
            </div>
            <TemplatesList
              notesFolder={notesFolder}
              onOpenTemplates={onOpenTemplates}
            />
          </div>
        </SettingsCard>
      </SettingsSection>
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
        getErrorMessage(error, "Failed to open templates folder"),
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

function TemplatesList({
  notesFolder,
  onOpenTemplates,
}: {
  notesFolder: string | null;
  onOpenTemplates?: () => void;
}) {
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);

  useEffect(() => {
    if (!notesFolder) {
      setTemplates([]);
      return;
    }
    loadAllTemplates()
      .then(setTemplates)
      .catch(() => setTemplates([]));
  }, [notesFolder]);

  if (templates.length === 0) {
    return (
      <SettingsEmptyState>
        No templates in <code className="font-mono">templates/</code> yet.
      </SettingsEmptyState>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {templates.map((tpl) =>
        onOpenTemplates ? (
          <button
            key={tpl.id}
            type="button"
            onClick={onOpenTemplates}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-bg-muted/70 hover:bg-bg-emphasis border border-transparent hover:border-border text-xs text-text transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <NoteIcon className="w-3.5 h-3.5 stroke-[1.5] text-text-muted" />
            <span>{tpl.name}</span>
          </button>
        ) : (
          <span
            key={tpl.id}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-bg-muted/70 text-xs text-text"
          >
            <NoteIcon className="w-3.5 h-3.5 stroke-[1.5] text-text-muted" />
            <span>{tpl.name}</span>
          </span>
        ),
      )}
    </div>
  );
}

function FoldersToggle({ id }: { id?: string }) {
  const { notesFolder } = useNotes();
  const [foldersEnabled, setFoldersEnabled] = useState<boolean | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  useEffect(() => {
    if (!notesFolder) {
      setFoldersEnabled(true);
      return;
    }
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
    if (isUpdating || !notesFolder) return;
    setIsUpdating(true);
    try {
      const settings = await invoke<Settings>("get_settings");
      await invoke("update_settings", {
        newSettings: { ...settings, foldersEnabled: enabled },
      });
      setFoldersEnabled(enabled);
    } catch (error) {
      toast.error(getErrorMessage(error, "Failed to update folder setting"));
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <ToggleSwitch
      id={id}
      checked={foldersEnabled !== false}
      onChange={(next) => void handleToggle(next)}
      disabled={!notesFolder || foldersEnabled === null || isUpdating}
      ariaLabel="Enable nested folders"
    />
  );
}
