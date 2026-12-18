import { useState, useCallback, useRef, useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { toast } from "sonner";
import { Editor, type PreviewModeData } from "../editor/Editor";
import { Button } from "../ui";
import { useShortcuts } from "../../context/ThemeContext";
import { matchesShortcut } from "../../lib/shortcuts";
import { cleanTitle, getErrorMessage } from "../../lib/utils";
import * as filesService from "../../services/files";

interface PreviewAppProps {
  filePath: string;
}

export function PreviewApp({ filePath }: PreviewAppProps) {
  const { getShortcut } = useShortcuts();
  const [content, setContent] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [modified, setModified] = useState(0);
  const [hasExternalChanges, setHasExternalChanges] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [focusMode, setFocusMode] = useState(false);
  const modifiedRef = useRef(0);
  modifiedRef.current = modified;
  const contentLoadedRef = useRef(false);
  contentLoadedRef.current = content !== null;

  const loadFile = useCallback(() => {
    setLoadError(null);
    filesService
      .readFileDirect(filePath)
      .then((result) => {
        setContent(result.content);
        setTitle(result.title);
        setModified(result.modified);
        modifiedRef.current = result.modified;
      })
      .catch((error) => {
        console.error("Failed to load file:", error);
        const msg = getErrorMessage(error, "Could not open this file");
        setLoadError(msg);
        toast.error(`Failed to load file: ${msg}`);
      });
  }, [filePath]);

  // Load file on mount
  useEffect(() => {
    loadFile();
  }, [loadFile]);

  // Keep native window title synced with the loaded file
  useEffect(() => {
    const label = title ? `${cleanTitle(title)} — AlderPad` : "AlderPad";
    getCurrentWindow().setTitle(label).catch(() => {});
  }, [title]);

  // Listen for window focus to detect external changes (compares live disk modified timestamp)
  useEffect(() => {
    const handleFocus = async () => {
      if (!contentLoadedRef.current) return;
      try {
        const result = await filesService.readFileDirect(filePath);
        if (result.modified !== modifiedRef.current) {
          setHasExternalChanges(true);
        }
      } catch {
        // File may have been deleted
      }
    };

    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [filePath]);

  const save = useCallback(
    async (newContent: string) => {
      try {
        const result = await filesService.saveFileDirect(filePath, newContent);
        modifiedRef.current = result.modified;
        setContent(newContent);
        setModified(result.modified);
        setTitle(result.title);
        setHasExternalChanges(false);
      } catch (error) {
        console.error("Failed to save file:", error);
        toast.error(`Failed to save: ${error}`);
      }
    },
    [filePath],
  );

  const reload = useCallback(async () => {
    try {
      const result = await filesService.readFileDirect(filePath);
      setContent(result.content);
      setTitle(result.title);
      setModified(result.modified);
      setHasExternalChanges(false);
      setReloadVersion((v) => v + 1);
    } catch (error) {
      console.error("Failed to reload file:", error);
      toast.error(`Failed to reload: ${error}`);
    }
  }, [filePath]);

  // Listen for preview-file-change events
  useEffect(() => {
    const unlisten = listen<string>("preview-file-change", () => {
      setHasExternalChanges(true);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // Keyboard shortcuts for preview mode (respects user's customized shortcuts)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcut(e, getShortcut("focusMode"))) {
        e.preventDefault();
        setFocusMode((prev) => !prev);
        return;
      }

      if (matchesShortcut(e, getShortcut("toggleSourceMode"))) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("toggle-source-mode"));
        return;
      }

      if (matchesShortcut(e, getShortcut("printNote"))) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("print-note"));
        return;
      }

      if (matchesShortcut(e, getShortcut("reloadNote"))) {
        e.preventDefault();
        reload();
        return;
      }

      // Escape: Exit focus mode
      if (e.key === "Escape" && focusMode) {
        e.preventDefault();
        setFocusMode(false);
        return;
      }

      // Trap Tab to prevent focus leaving editor (only when editor is focused)
      if (e.key === "Tab") {
        const active = document.activeElement;
        const editorEl = document.querySelector(".ProseMirror");
        if (editorEl && editorEl.contains(active)) {
          e.preventDefault();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [focusMode, reload, getShortcut]);

  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);

  const handleSaveToFolder = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      // Flush any pending 500ms debounced save so latest edits are included in the import
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        window.dispatchEvent(
          new CustomEvent("flush-editor-save", { detail: { resolve: done } }),
        );
        setTimeout(done, 1500);
      });
      await filesService.importFileToFolder(filePath);
      // Backend shows & focuses main window and selects imported note; close this preview
      await getCurrentWindow().close();
    } catch (error) {
      console.error("Failed to save to folder:", error);
      toast.error(`Failed to save to folder: ${error}`);
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [filePath]);

  const previewData: PreviewModeData = {
    content,
    title,
    filePath,
    modified,
    hasExternalChanges,
    reloadVersion,
    save,
    reload,
  };

  if (loadError && content === null) {
    return (
      <div className="h-full min-h-0 flex flex-col items-center justify-center bg-bg text-text p-6 text-center gap-3">
        <h1 className="text-base font-semibold text-text">
          Couldn&apos;t open file
        </h1>
        <p className="text-xs font-mono text-text-muted max-w-md break-all">
          {filePath}
        </p>
        <p className="text-sm text-danger max-w-md">{loadError}</p>
        <div className="flex items-center gap-2 mt-2">
          <Button variant="primary" size="sm" onClick={loadFile}>
            Retry
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void getCurrentWindow().close()}
          >
            Close
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 flex flex-col bg-bg text-text">
      <Editor
        focusMode={focusMode}
        previewMode={previewData}
        onSaveToFolder={handleSaveToFolder}
        saveToFolderDisabled={isSaving}
      />
    </div>
  );
}
