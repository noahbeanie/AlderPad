import type { NoteMetadata } from "../types/note";
import { cleanTitle } from "./utils";

export interface ParsedWikilink {
  raw: string;
  /** Target note path or title (without `#heading` or `|alias`). */
  target: string;
  /** Optional heading anchor (without leading `#`). */
  heading?: string;
  /** Optional display alias (without leading `|`). */
  alias?: string;
  /** Clean label to render inline inside the editor. */
  display: string;
}

/**
 * Parse raw wikilink interior syntax:
 *   `Note`
 *   `Folder/Note`
 *   `Folder/Note|Display Name`
 *   `Folder/Note#Section|Display Name`
 *   `Note#Section`
 */
export function parseWikilink(raw: string): ParsedWikilink {
  const trimmed = raw.trim();
  const pipeIdx = trimmed.indexOf("|");
  const leftEnd =
    pipeIdx > 0 && trimmed[pipeIdx - 1] === "\\" ? pipeIdx - 1 : pipeIdx;
  const left = (pipeIdx >= 0 ? trimmed.slice(0, leftEnd) : trimmed).trim();
  const rawAlias = pipeIdx >= 0 ? trimmed.slice(pipeIdx + 1).trim() : "";
  const alias = rawAlias || undefined;

  const hashIdx = left.indexOf("#");
  const target = (hashIdx >= 0 ? left.slice(0, hashIdx) : left)
    .trim()
    .replace(/\\/g, "/");
  const rawHeading = hashIdx >= 0 ? left.slice(hashIdx + 1).trim() : "";
  const heading = rawHeading || undefined;

  const withoutExt = target.replace(/\.md$/i, "");
  const leaf = withoutExt.includes("/")
    ? withoutExt.slice(withoutExt.lastIndexOf("/") + 1)
    : withoutExt;

  let display: string;
  if (alias) {
    display = alias;
  } else if (leaf) {
    const cleanLeaf = cleanTitle(leaf);
    display = heading ? `${cleanLeaf} › ${heading}` : cleanLeaf;
  } else if (heading) {
    display = heading;
  } else {
    display = trimmed;
  }

  return { raw: trimmed, target, heading, alias, display };
}

/**
 * Resolve a wikilink against the workspace's notes list.
 * Supports folder-qualified paths (`Getting Started/Editor & Formatting`),
 * optional `.md` suffix, `|alias`, `#heading`, and bare titles.
 */
export function resolveWikilink(
  raw: string,
  notes: NoteMetadata[],
): { parsed: ParsedWikilink; note: NoteMetadata | null } {
  const parsed = parseWikilink(raw);
  const normalizedTarget = parsed.target
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.md$/i, "");

  if (!normalizedTarget) {
    return { parsed, note: null };
  }

  const lower = normalizedTarget.toLowerCase();

  // 1. Exact folder-qualified or root ID match
  const byId = notes.find((n) => n.id.toLowerCase() === lower);
  if (byId) return { parsed, note: byId };

  // 2. If a folder path was specified, also match folder prefix + clean title
  if (lower.includes("/")) {
    const slashIdx = lower.lastIndexOf("/");
    const folderPart = lower.slice(0, slashIdx);
    const titlePart = lower.slice(slashIdx + 1);
    const byFolderAndTitle = notes.find((n) => {
      const nSlash = n.id.lastIndexOf("/");
      if (nSlash < 0) return false;
      const nFolder = n.id.slice(0, nSlash).toLowerCase();
      if (nFolder !== folderPart) return false;
      return (
        n.title.toLowerCase() === titlePart ||
        cleanTitle(n.title).toLowerCase() === titlePart
      );
    });
    return { parsed, note: byFolderAndTitle ?? null };
  }

  // 3. Bare title or leaf match across folders (prefer root note on tie)
  const matches = notes.filter((n) => {
    const leaf = n.id.includes("/")
      ? n.id.slice(n.id.lastIndexOf("/") + 1)
      : n.id;
    return (
      n.title.toLowerCase() === lower ||
      cleanTitle(n.title).toLowerCase() === lower ||
      leaf.toLowerCase() === lower
    );
  });

  if (matches.length === 0) return { parsed, note: null };
  const rootMatch = matches.find((n) => !n.id.includes("/"));
  return { parsed, note: rootMatch ?? matches[0] };
}

/**
 * Replace the first ATX `# Heading` in a markdown document (skipping optional
 * YAML frontmatter), or prepend one if none exists.
 */
export function replaceNoteHeading(content: string, newTitle: string): string {
  const trimmed = newTitle.trim();
  if (!trimmed) return content;

  const normalized = content.replace(/\r\n/g, "\n");
  let prefix = "";
  let body = normalized;

  if (body.startsWith("---\n")) {
    const endIdx = body.indexOf("\n---\n", 3);
    if (endIdx !== -1) {
      prefix = body.slice(0, endIdx + 5);
      body = body.slice(endIdx + 5);
    } else if (body.endsWith("\n---")) {
      return `${body}\n\n# ${trimmed}\n\n`;
    }
  }

  const lines = body.split("\n");
  const firstNonEmpty = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmpty === -1) {
    return `${prefix}# ${trimmed}\n\n`;
  }

  if (/^\s{0,3}#\s+/.test(lines[firstNonEmpty])) {
    lines[firstNonEmpty] = `# ${trimmed}`;
    return `${prefix}${lines.join("\n")}`;
  }

  return `${prefix}# ${trimmed}\n\n${body}`;
}
