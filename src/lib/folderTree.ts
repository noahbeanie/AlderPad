import type { NoteMetadata, FolderNode, NoteSortOrder } from "../types/note";
import { cleanTitle } from "./utils";

export interface FolderTreeData {
  rootNotes: NoteMetadata[];
  folders: FolderNode[];
}

export function sortNotesByOrder(
  notes: NoteMetadata[],
  customOrder?: string[],
  sortOrder: NoteSortOrder = "custom",
): NoteMetadata[] {
  if (sortOrder === "modified") {
    return [...notes].sort(
      (a, b) =>
        b.modified - a.modified ||
        cleanTitle(a.title).localeCompare(cleanTitle(b.title), undefined, {
          sensitivity: "base",
        }),
    );
  }
  if (sortOrder === "title") {
    return [...notes].sort((a, b) =>
      cleanTitle(a.title).localeCompare(cleanTitle(b.title), undefined, {
        sensitivity: "base",
      }),
    );
  }
  if (sortOrder === "created") {
    return [...notes].sort((a, b) => {
      const ac = a.created && a.created > 0 ? a.created : a.modified;
      const bc = b.created && b.created > 0 ? b.created : b.modified;
      return bc - ac || b.modified - a.modified;
    });
  }
  if (!customOrder || customOrder.length === 0) {
    return [...notes].sort((a, b) => b.modified - a.modified);
  }
  const indexMap = new Map<string, number>();
  customOrder.forEach((id, idx) => indexMap.set(id, idx));
  return [...notes].sort((a, b) => {
    const ai = indexMap.get(a.id);
    const bi = indexMap.get(b.id);
    // Newly created notes not yet in customOrder appear at the top (newest first)
    if (ai === undefined && bi === undefined) return b.modified - a.modified;
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    return ai - bi;
  });
}

export function sortFoldersByOrder(
  folders: FolderNode[],
  customOrder?: string[],
): FolderNode[] {
  if (!customOrder || customOrder.length === 0) {
    return [...folders].sort((a, b) => a.name.localeCompare(b.name));
  }
  const indexMap = new Map<string, number>();
  customOrder.forEach((path, idx) => indexMap.set(path, idx));
  return [...folders].sort((a, b) => {
    const ai = indexMap.get(a.path);
    const bi = indexMap.get(b.path);
    if (ai === undefined && bi === undefined) {
      return a.name.localeCompare(b.name);
    }
    if (ai === undefined) return 1;
    if (bi === undefined) return -1;
    return ai - bi;
  });
}

export function buildFolderTree(
  notes: NoteMetadata[],
  pinnedIds: Set<string>,
  knownFolders?: string[],
  noteOrder?: Record<string, string[]>,
  folderOrder?: Record<string, string[]>,
  sortOrder: NoteSortOrder = "custom",
): FolderTreeData {
  const rootNotes: NoteMetadata[] = [];
  const folderMap = new Map<string, FolderNode>();

  function ensureFolder(rawPath: string): FolderNode | null {
    const path = rawPath
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    if (!path) return null;
    const existing = folderMap.get(path);
    if (existing) return existing;

    const parts = path.split("/");
    const name = parts[parts.length - 1];
    const node: FolderNode = { name, path, children: [], notes: [] };
    folderMap.set(path, node);

    if (parts.length > 1) {
      const parentPath = parts.slice(0, -1).join("/");
      const parent = ensureFolder(parentPath);
      if (parent && !parent.children.some((c) => c.path === path)) {
        parent.children.push(node);
      }
    }

    return node;
  }

  // Ensure all known disk folders exist in the tree (even if empty)
  if (knownFolders) {
    for (const folderPath of knownFolders) {
      ensureFolder(folderPath);
    }
  }

  for (const note of notes) {
    const lastSlash = note.id.lastIndexOf("/");
    if (lastSlash === -1) {
      rootNotes.push(note);
    } else {
      const folderPath = note.id.substring(0, lastSlash);
      const folder = ensureFolder(folderPath);
      if (folder) {
        folder.notes.push(note);
      } else {
        rootNotes.push(note);
      }
    }
  }

  function sortNode(node: FolderNode) {
    node.children = sortFoldersByOrder(node.children, folderOrder?.[node.path]);
    const pinnedInFolder = sortNotesByOrder(
      node.notes.filter((n) => pinnedIds.has(n.id)),
      noteOrder?.[node.path],
      sortOrder,
    );
    const unpinnedInFolder = sortNotesByOrder(
      node.notes.filter((n) => !pinnedIds.has(n.id)),
      noteOrder?.[node.path],
      sortOrder,
    );
    node.notes = [...pinnedInFolder, ...unpinnedInFolder];
    node.children.forEach(sortNode);
  }

  const topLevelFolders = sortFoldersByOrder(
    Array.from(folderMap.values()).filter((f) => !f.path.includes("/")),
    folderOrder?.[""],
  );
  topLevelFolders.forEach(sortNode);

  const sortedRootNotes = sortNotesByOrder(rootNotes, noteOrder?.[""], sortOrder);

  return { rootNotes: sortedRootNotes, folders: topLevelFolders };
}

export type TreeItem =
  | { type: "note"; id: string; pinned?: true }
  | { type: "folder"; path: string };

/** Build a flat list of visible tree items in sidebar visual order (Pinned -> Folders -> Notes). */
export function getVisibleItems(
  tree: FolderTreeData,
  pinnedNotes: NoteMetadata[],
  pinnedIds: Set<string>,
  collapsedFolders: Set<string>,
  collapsedSections?: Set<string>,
): TreeItem[] {
  const items: TreeItem[] = [];

  function walkFolder(folder: FolderNode) {
    items.push({ type: "folder", path: folder.path });
    if (!collapsedFolders.has(folder.path)) {
      for (const child of folder.children) {
        walkFolder(child);
      }
      for (const note of folder.notes) {
        items.push({ type: "note", id: note.id });
      }
    }
  }

  // 1. All pinned notes (unfiled + folder shortcuts)
  if (!collapsedSections?.has("pinned")) {
    for (const note of pinnedNotes) {
      items.push({ type: "note", id: note.id, pinned: true });
    }
  }

  // 2. All folders (in user's custom drag order)
  if (!collapsedSections?.has("folders")) {
    for (const folder of tree.folders) {
      walkFolder(folder);
    }
  }

  // 3. Unpinned top-level notes
  if (!collapsedSections?.has("notes")) {
    for (const note of tree.rootNotes) {
      if (!pinnedIds.has(note.id)) {
        items.push({ type: "note", id: note.id });
      }
    }
  }

  return items;
}

export function countNotesInFolder(folder: FolderNode): number {
  let count = folder.notes.length;
  for (const child of folder.children) {
    count += countNotesInFolder(child);
  }
  return count;
}

/** Find a FolderNode anywhere in the folder tree by its full relative path. */
export function findFolderByPath(
  folders: FolderNode[],
  targetPath: string,
): FolderNode | null {
  for (const folder of folders) {
    if (folder.path === targetPath) return folder;
    if (targetPath.startsWith(folder.path + "/")) {
      const found = findFolderByPath(folder.children, targetPath);
      if (found) return found;
    }
  }
  return null;
}
