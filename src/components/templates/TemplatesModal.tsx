import { useState, useEffect, useCallback, useRef } from "react";
import { toast } from "sonner";
import {
  loadAllTemplates,
  saveTemplate,
  deleteTemplate,
  openTemplatesFolder,
  getTemplatePreview,
  type NoteTemplate,
} from "../../lib/templates";
import { Button } from "../ui";
import { getErrorMessage } from "../../lib/utils";
import {
  XIcon,
  PlusIcon,
  NoteIcon,
  PencilIcon,
  TrashIcon,
  FolderIcon,
  CheckIcon,
} from "../icons";

interface TemplatesModalProps {
  open: boolean;
  onClose: () => void;
  onEditTemplate: (template: NoteTemplate) => void;
  onTemplatesChanged?: () => void;
}

export function TemplatesModal({
  open,
  onClose,
  onEditTemplate,
  onTemplatesChanged,
}: TemplatesModalProps) {
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const newInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const submittingRef = useRef(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await loadAllTemplates();
      setTemplates(list);
    } catch (err) {
      console.error("Failed to load templates:", err);
      setTemplates([]);
      toast.error(getErrorMessage(err, "Failed to load templates"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setCreating(false);
    setNewName("");
    setRenamingId(null);
    void refresh();
    requestAnimationFrame(() => dialogRef.current?.focus());
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open, refresh]);

  useEffect(() => {
    if (creating) {
      requestAnimationFrame(() => newInputRef.current?.focus());
    }
  }, [creating]);

  useEffect(() => {
    if (renamingId) {
      requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
    }
  }, [renamingId]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (creating) {
          setCreating(false);
          setNewName("");
        } else if (renamingId) {
          setRenamingId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, creating, renamingId, onClose]);

  const handleCreate = async () => {
    if (submittingRef.current) return;
    const trimmed = newName.trim();
    if (!trimmed) return;
    submittingRef.current = true;
    try {
      const existing = templates.find(
        (t) => t.name.toLowerCase() === trimmed.toLowerCase(),
      );
      if (existing) {
        toast.error(`A template named "${existing.name}" already exists`);
        return;
      }
      const created = await saveTemplate(trimmed, `# ${trimmed}\n\n`);
      setCreating(false);
      setNewName("");
      onTemplatesChanged?.();
      onClose();
      onEditTemplate(created);
    } catch (err) {
      toast.error(
        typeof err === "string" ? err : "Failed to create template",
      );
    } finally {
      submittingRef.current = false;
    }
  };

  const handleCommitRename = async (tpl: NoteTemplate) => {
    if (submittingRef.current) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === tpl.name) {
      setRenamingId(null);
      return;
    }
    submittingRef.current = true;
    try {
      await saveTemplate(trimmed, tpl.content, tpl.id);
      setRenamingId(null);
      await refresh();
      onTemplatesChanged?.();
      toast.success(`Renamed to "${trimmed}"`);
    } catch (err) {
      toast.error(
        typeof err === "string" ? err : "Failed to rename template",
      );
    } finally {
      submittingRef.current = false;
    }
  };

  const handleDelete = async (tpl: NoteTemplate) => {
    try {
      await deleteTemplate(tpl.id);
      setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
      onTemplatesChanged?.();
      toast(`Deleted "${tpl.name}"`, {
        duration: 6000,
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await saveTemplate(tpl.name, tpl.content);
              await refresh();
              onTemplatesChanged?.();
              toast.success(`Restored "${tpl.name}"`);
            } catch {
              toast.error("Failed to restore template");
            }
          },
        },
      });
    } catch (err) {
      toast.error(
        typeof err === "string" ? err : "Failed to delete template",
      );
    }
  };

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 bg-black/45 dark:bg-black/65 backdrop-blur-xs z-40 animate-fade-in"
        onClick={onClose}
      />

      <div
        className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 pointer-events-none"
        role="dialog"
        aria-modal="true"
        aria-labelledby="templates-modal-title"
      >
        <div
          ref={dialogRef}
          tabIndex={-1}
          className="w-full max-w-xl max-h-[72vh] bg-bg rounded-xl shadow-2xl border border-border overflow-hidden flex flex-col animate-slide-down pointer-events-auto outline-none"
        >
          {/* Header */}
          <div className="flex items-center justify-between pl-5 pr-3 py-3 border-b border-border shrink-0">
            <h2
              id="templates-modal-title"
              className="text-base font-medium text-text"
            >
              Templates
            </h2>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setRenamingId(null);
                  setCreating(true);
                }}
                className="gap-1.5"
              >
                <PlusIcon className="w-3.5 h-3.5 stroke-[2]" />
                New Template
              </Button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="p-1 rounded-md text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
              >
                <XIcon className="w-4.5 h-4.5" />
              </button>
            </div>
          </div>

          {/* Inline new template row */}
          {creating && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleCreate();
              }}
              className="px-4 py-2.5 border-b border-border bg-bg-secondary/50 flex items-center gap-2 shrink-0"
            >
              <input
                ref={newInputRef}
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Template name (e.g. Weekly Review)…"
                className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-bg border border-border focus:border-accent/60 text-sm text-text placeholder:text-text-muted/60 outline-none"
              />
              <Button type="submit" size="sm" disabled={!newName.trim()}>
                Create &amp; Edit
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCreating(false);
                  setNewName("");
                }}
              >
                Cancel
              </Button>
            </form>
          )}

          {/* Template list */}
          <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-1">
            {loading && templates.length === 0 ? (
              <div className="py-10 text-center text-sm text-text-muted">
                Loading templates…
              </div>
            ) : templates.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <p className="text-sm text-text-muted mb-3">
                  No templates yet. Create one or save any note as a template.
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setCreating(true)}
                  className="gap-1.5"
                >
                  <PlusIcon className="w-3.5 h-3.5 stroke-[2]" />
                  Create your first template
                </Button>
              </div>
            ) : (
              templates.map((tpl) => {
                const isRenaming = renamingId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className="group flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-bg-muted/70 transition-colors"
                  >
                    <NoteIcon className="w-4 h-4 stroke-[1.6] text-accent shrink-0" />

                    {isRenaming ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleCommitRename(tpl);
                        }}
                        className="flex-1 min-w-0 flex items-center gap-1.5"
                      >
                        <input
                          ref={renameInputRef}
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => void handleCommitRename(tpl)}
                          className="flex-1 min-w-0 h-7 px-2 rounded bg-bg border border-accent/60 text-sm text-text outline-none"
                        />
                        <button
                          type="submit"
                          aria-label="Save name"
                          onMouseDown={(e) => e.preventDefault()}
                          className="p-1 rounded text-accent hover:bg-bg-emphasis cursor-pointer"
                        >
                          <CheckIcon className="w-3.5 h-3.5 stroke-[2]" />
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onEditTemplate(tpl);
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="text-sm font-medium text-text truncate">
                          {tpl.name}
                        </div>
                        <div className="text-xs text-text-muted/75 truncate">
                          {getTemplatePreview(tpl.content)}
                        </div>
                      </button>
                    )}

                    {!isRenaming && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onEditTemplate(tpl);
                          }}
                          className="px-2 py-1 rounded-md text-xs font-medium text-text-muted hover:text-text hover:bg-bg-emphasis transition-colors cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCreating(false);
                            setRenamingId(tpl.id);
                            setRenameValue(tpl.name);
                          }}
                          title="Rename template"
                          aria-label={`Rename ${tpl.name}`}
                          className="p-1.5 rounded-md text-text-muted hover:text-text hover:bg-bg-emphasis transition-colors cursor-pointer"
                        >
                          <PencilIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(tpl)}
                          title="Delete template"
                          aria-label={`Delete ${tpl.name}`}
                          className="p-1.5 rounded-md text-text-muted hover:text-red-500 hover:bg-bg-emphasis transition-colors cursor-pointer"
                        >
                          <TrashIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-2.5 border-t border-border/70 bg-bg-secondary/50 flex items-center justify-between gap-3 text-[11px] text-text-muted/80 shrink-0 select-none">
            <span>
              Use{" "}
              <code className="px-1 py-0.5 rounded bg-bg-muted text-text/85">
                {"{{date}}"}
              </code>{" "}
              or{" "}
              <code className="px-1 py-0.5 rounded bg-bg-muted text-text/85">
                {"{{time}}"}
              </code>{" "}
              for auto-filled dates
            </span>
            <button
              type="button"
              onClick={() => {
                void openTemplatesFolder().catch(() =>
                  toast.error("Failed to open templates folder"),
                );
              }}
              className="inline-flex items-center gap-1 text-text-muted hover:text-text transition-colors cursor-pointer shrink-0"
            >
              <FolderIcon className="w-3.5 h-3.5 stroke-[1.6]" />
              Open folder
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
