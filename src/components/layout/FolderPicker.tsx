import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { useNotes } from "../../context/NotesContext";
import { useTheme } from "../../context/ThemeContext";
import { Button } from "../ui";
import { FolderIcon, SpinnerIcon } from "../icons";
import { isMac } from "../../lib/platform";
import { getErrorMessage } from "../../lib/utils";

function formatShortFolderPath(fullPath: string): string {
  const winMatch = fullPath.match(/^[A-Za-z]:\\Users\\[^\\]+\\(.+)$/);
  if (winMatch) return winMatch[1];
  const normalized = fullPath.replace(/\\/g, "/");
  const match = normalized.match(/^\/(?:home|Users)\/[^/]+\/(.+)$/);
  if (match) return `~/${match[1]}`;
  return fullPath;
}

export function FolderPicker() {
  const { setNotesFolder } = useNotes();
  const { reloadSettings } = useTheme();
  const [isConnecting, setIsConnecting] = useState(false);
  const [isPicking, setIsPicking] = useState(false);
  const [defaultFolder, setDefaultFolder] = useState<string | null>(null);

  useEffect(() => {
    invoke<string>("get_default_notes_folder")
      .then((path) => {
        if (path && typeof path === "string") setDefaultFolder(path);
      })
      .catch(() => {});
  }, []);

  const applyFolder = async (path: string) => {
    setIsConnecting(true);
    try {
      await setNotesFolder(path);
      // Reload theme/font settings from the new folder's .alderpad/settings.json
      await reloadSettings();
    } catch (err) {
      console.error("Failed to select folder:", err);
      toast.error(getErrorMessage(err, "Could not open that folder"));
    } finally {
      setIsConnecting(false);
    }
  };

  const handleSelectFolder = async () => {
    if (isPicking || isConnecting) return;
    setIsPicking(true);
    try {
      const selected = await invoke<string | null>("open_folder_dialog", {
        defaultPath: null,
      });

      if (selected && typeof selected === "string") {
        await applyFolder(selected);
      }
    } catch (err) {
      console.error("Failed to open folder dialog:", err);
      toast.error("Could not open folder picker");
    } finally {
      setIsPicking(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-bg-secondary">
      {/* Draggable title bar area */}
      {isMac && <div className="h-10 shrink-0" data-tauri-drag-region />}

      <div className="flex-1 flex items-center justify-center">
        <div className="text-center p-8 max-w-lg w-full select-none">
          <img
            src="/alderpad-icon.png"
            alt="AlderPad"
            className="w-24 h-24 object-contain mx-auto mb-5 drop-shadow-md animate-fade-in-up"
            style={{ animationDelay: "0ms" }}
          />

          <h1
            className="text-2xl text-text font-semibold mb-1.5 tracking-[-0.02em] animate-fade-in-up"
            style={{ animationDelay: "100ms" }}
          >
            AlderPad
          </h1>
          <p
            className="text-sm text-text-muted mb-2 animate-fade-in-up"
            style={{ animationDelay: "100ms" }}
          >
            Choose where to keep your notes.
          </p>
          <p
            className="text-xs text-text-muted/80 mb-6 animate-fade-in-up"
            style={{ animationDelay: "100ms" }}
          >
            Existing files are never overwritten. Sample notes are only added to
            an empty folder.
          </p>
          <div
            className="flex flex-col items-center gap-2.5 animate-fade-in-up"
            style={{ animationDelay: "200ms" }}
          >
            {defaultFolder ? (
              <>
                <Button
                  variant="primary"
                  onClick={() => void applyFolder(defaultFolder)}
                  size="xl"
                  disabled={isConnecting || isPicking}
                  className="gap-2"
                >
                  {isConnecting ? (
                    <SpinnerIcon className="w-4 h-4 stroke-[1.8] animate-spin" />
                  ) : (
                    <FolderIcon className="w-4 h-4 stroke-[1.7]" />
                  )}
                  {isConnecting
                    ? "Opening folder…"
                    : "Use Default Folder"}
                </Button>
                <span className="text-[11px] font-mono text-text-muted/75">
                  {formatShortFolderPath(defaultFolder)}
                </span>
                <Button
                  variant="ghost"
                  onClick={handleSelectFolder}
                  size="sm"
                  disabled={isConnecting || isPicking}
                  className="mt-1 text-text-muted hover:text-text"
                >
                  Choose another folder…
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                onClick={handleSelectFolder}
                size="xl"
                disabled={isConnecting || isPicking}
                className="gap-2"
              >
                {isConnecting && (
                  <SpinnerIcon className="w-4 h-4 stroke-[1.8] animate-spin" />
                )}
                {isConnecting ? "Opening folder…" : "Select Folder"}
              </Button>
            )}
          </div>

          <p
            className="mt-4 text-xs text-text-muted/60 animate-fade-in-up"
            style={{ animationDelay: "300ms" }}
          >
            Change anytime in Settings → General
          </p>
        </div>
      </div>
    </div>
  );
}
