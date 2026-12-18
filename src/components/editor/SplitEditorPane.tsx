import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Editor, type PreviewModeData } from "./Editor";
import { Button } from "../ui";
import { XIcon } from "../icons";
import * as notesService from "../../services/notes";
import { getErrorMessage } from "../../lib/utils";

interface SplitEditorPaneProps {
  noteId: string;
  onNoteIdChange: (newId: string) => void;
  onClose: () => void;
  onNoteSaved: () => void | Promise<void>;
}

export function SplitEditorPane({
  noteId,
  onNoteIdChange,
  onClose,
  onNoteSaved,
}: SplitEditorPaneProps) {
  const [content, setContent] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [filePath, setFilePath] = useState("");
  const [modified, setModified] = useState(0);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const activeIdRef = useRef(noteId);
  activeIdRef.current = noteId;
  const lastLoadedIdRef = useRef<string | null>(null);
  const modifiedRef = useRef(0);
  const reqIdRef = useRef(0);

  const loadNote = useCallback(async (id: string) => {
    const reqId = ++reqIdRef.current;
    setLoadError(null);
    try {
      const note = await notesService.readNote(id);
      if (reqIdRef.current !== reqId) return;
      lastLoadedIdRef.current = id;
      modifiedRef.current = note.modified;
      setContent(note.content);
      setTitle(note.title);
      setFilePath(note.path);
      setModified(note.modified);
      setReloadVersion((v) => v + 1);
    } catch (err) {
      if (reqIdRef.current !== reqId) return;
      console.error("Failed to open split note:", err);
      setLoadError(getErrorMessage(err, "Could not load note"));
    }
  }, []);

  useEffect(() => {
    if (lastLoadedIdRef.current === noteId) return;
    void loadNote(noteId);
  }, [noteId, loadNote]);

  const save = useCallback(
    async (newContent: string) => {
      try {
        const updated = await notesService.saveNote(
          activeIdRef.current,
          newContent,
          modifiedRef.current || undefined,
        );
        modifiedRef.current = updated.modified;
        setModified(updated.modified);
        setTitle(updated.title);
        setFilePath(updated.path);
        setContent(newContent);
        if (updated.id !== activeIdRef.current) {
          activeIdRef.current = updated.id;
          lastLoadedIdRef.current = updated.id;
          await onNoteSaved();
          onNoteIdChange(updated.id);
        } else {
          void onNoteSaved();
        }
      } catch (err) {
        console.error("Failed to save split note:", err);
        toast.error(getErrorMessage(err, "Failed to save note"));
      }
    },
    [onNoteIdChange, onNoteSaved],
  );

  const reload = useCallback(async () => {
    await loadNote(activeIdRef.current);
  }, [loadNote]);

  const previewMode = useMemo<PreviewModeData>(
    () => ({
      id: noteId,
      content,
      title,
      filePath,
      modified,
      hasExternalChanges: false,
      reloadVersion,
      save,
      reload,
    }),
    [noteId, content, title, filePath, modified, reloadVersion, save, reload],
  );

  if (loadError) {
    return (
      <div className="flex-1 min-w-0 h-full border-l border-border bg-bg flex flex-col items-center justify-center p-6 text-center gap-3">
        <p className="text-sm text-danger">{loadError}</p>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadNote(noteId)}>
            Retry
          </Button>
          <Button variant="ghost" size="sm" onClick={onClose} className="gap-1">
            <XIcon className="w-3.5 h-3.5" />
            Close
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-split-pane
      className="flex-1 min-w-0 h-full border-l border-border flex flex-col overflow-hidden"
    >
      <Editor
        previewMode={previewMode}
        isSplitPane
        onCloseSplit={onClose}
      />
    </div>
  );
}
