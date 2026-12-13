import { invoke } from "@tauri-apps/api/core";
import type { Note, NoteMetadata, Settings } from "../types/note";

export async function getNotesFolder(): Promise<string | null> {
  return invoke("get_notes_folder");
}

export async function setNotesFolder(path: string): Promise<void> {
  return invoke("set_notes_folder", { path });
}

export async function listNotes(): Promise<NoteMetadata[]> {
  return invoke("list_notes");
}

export async function readNote(id: string): Promise<Note> {
  return invoke("read_note", { id });
}

export async function saveNote(
  id: string | null,
  content: string,
  expectedModified?: number,
): Promise<Note> {
  return invoke("save_note", {
    id,
    content,
    expectedModified: expectedModified ?? null,
  });
}

export interface TrashedNote {
  trashId: string;
  originalId: string;
  title: string;
  deletedAt: number;
}

export interface DailyNoteResult {
  note: Note;
  created: boolean;
}

export async function deleteNote(id: string): Promise<TrashedNote> {
  return invoke("delete_note", { id });
}

export async function restoreTrashedNote(trashId: string): Promise<Note> {
  return invoke("restore_trashed_note", { trashId });
}

export async function listTrashedNotes(): Promise<TrashedNote[]> {
  return invoke("list_trashed_notes");
}

export async function permanentlyDeleteTrashedNote(trashId: string): Promise<void> {
  return invoke("permanently_delete_trashed_note", { trashId });
}

export async function emptyTrash(): Promise<void> {
  return invoke("empty_trash");
}

export async function openOrCreateDailyNote(dateStr?: string): Promise<DailyNoteResult> {
  return invoke("open_or_create_daily_note", { dateStr: dateStr ?? null });
}

export interface UnusedAsset {
  relativePath: string;
  name: string;
  sizeBytes: number;
}

export interface CleanupAssetsResult {
  deletedCount: number;
  freedBytes: number;
}

export async function listUnusedAssets(): Promise<UnusedAsset[]> {
  return invoke("list_unused_assets");
}

export async function cleanupUnusedAssets(
  relativePaths: string[],
): Promise<CleanupAssetsResult> {
  return invoke("cleanup_unused_assets", { relativePaths });
}

export async function openNoteInNewWindow(id: string): Promise<void> {
  return invoke("open_note_in_new_window", { id });
}

export async function createNote(targetFolder?: string): Promise<Note> {
  return invoke("create_note", { targetFolder: targetFolder ?? null });
}

export async function listFolders(): Promise<string[]> {
  return invoke("list_folders");
}

export async function createFolder(path: string): Promise<void> {
  return invoke("create_folder", { path });
}

export async function deleteFolder(path: string): Promise<void> {
  return invoke("delete_folder", { path });
}

export async function renameFolder(oldPath: string, newName: string): Promise<void> {
  return invoke("rename_folder", { oldPath, newName });
}

export async function moveNote(id: string, targetFolder: string): Promise<string> {
  return invoke("move_note", { id, targetFolder });
}

export async function moveFolder(path: string, targetParent: string): Promise<void> {
  return invoke("move_folder", { path, targetParent });
}

export async function duplicateNote(id: string): Promise<Note> {
  // Read the original note, then create a new one in the same folder
  const original = await readNote(id);
  const lastSlash = id.lastIndexOf("/");
  const folder = lastSlash > 0 ? id.substring(0, lastSlash) : undefined;
  const newNote = await createNote(folder);
  // Save with the original content (title will be extracted from content)
  const duplicatedContent = original.content.replace(/^# (.+)$/m, (_, title) => `# ${title} (Copy)`);
  return saveNote(newNote.id, duplicatedContent || original.content);
}

export async function getSettings(): Promise<Settings> {
  return invoke("get_settings");
}

export async function updateSettings(settings: Settings): Promise<void> {
  return invoke("update_settings", { newSettings: settings });
}

export interface SearchResult {
  id: string;
  title: string;
  preview: string;
  modified: number;
  score: number;
}

export async function searchNotes(query: string): Promise<SearchResult[]> {
  return invoke("search_notes", { query });
}

export async function startFileWatcher(): Promise<void> {
  return invoke("start_file_watcher");
}
