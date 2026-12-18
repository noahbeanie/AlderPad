import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Extract a readable message from an Error, a Tauri invoke string rejection, or fallback.
 */
export function getErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === "string" && err.trim().length > 0) {
    return err.trim();
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  return fallback;
}

/**
 * Clean title - remove markdown syntax and invisible characters
 */
export function cleanTitle(title: string | undefined): string {
  if (!title) return "Untitled";
  // Protect inline code spans so underscores/asterisks inside `code` are never stripped
  const codeSpans: string[] = [];
  const withPlaceholders = title.replace(/`([^`]+)`/g, (_, code: string) => {
    const idx = codeSpans.push(code) - 1;
    return `\uE000CODE${idx}\uE001`;
  });

  const cleaned = withPlaceholders
    // Remove heading markers (##, ###, etc.)
    .replace(/^#+\s+/, "")
    // Remove bold (**text** or __text__, respecting word boundaries for underscores)
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/(?<!\w)__(?!_)([\s\S]*?)(?<!_)__(?!\w)/g, "$1")
    // Remove italic (*text* or _text_, respecting word boundaries for underscores)
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/(?<!\w)_(?!_)([\s\S]*?)(?<!_)_(?!\w)/g, "$1")
    // Remove strikethrough (~~text~~)
    .replace(/~~(.*?)~~/g, "$1")
    // Remove images ![alt](url) - must come before links to avoid leaving "!"
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    // Remove links [text](url) - keep only text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Restore inline code spans
    .replace(/\uE000CODE(\d+)\uE001/g, (_, idx: string) => codeSpans[Number(idx)] ?? "")
    // Remove non-breaking spaces and other invisible characters
    .replace(/&nbsp;/g, " ")
    .replace(/\u00A0/g, " ")
    .replace(/\u200B/g, "")
    .trim();
  return cleaned || "Untitled";
}

/**
 * GitHub-compatible heading slug for inline Table of Contents links
 */
export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Format a unix timestamp (seconds) as an ultra-compact relative age
 * (e.g. "now", "2m", "10h", "6d", "2mo", "1y") for quiet sidebar rows.
 */
export function formatCompactAge(
  unixSeconds: number,
  nowMs: number = Date.now(),
): string {
  if (!unixSeconds || unixSeconds <= 0) return "";
  const diffSec = Math.max(0, Math.floor(nowMs / 1000) - unixSeconds);
  if (diffSec < 60) return "now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.min(11, Math.floor(days / 30))}mo`;
  const years = Math.floor(days / 365);
  return `${years}y`;
}

/** Join a notes folder root and a slash-separated note ID using the folder's path separator. */
export function joinNotePath(folder: string, noteId: string): string {
  const isWin = folder.includes("\\") || /^[A-Za-z]:/.test(folder);
  const sep = isWin ? "\\" : "/";
  let cleanFolder = folder.replace(/[/\\]+$/, "");
  if (isWin) {
    cleanFolder = cleanFolder.replace(/\//g, "\\");
  }
  const cleanId = noteId.replace(/^[/\\]+/, "").replace(/[/\\]/g, sep);
  return `${cleanFolder}${sep}${cleanId}.md`;
}

// eslint-disable-next-line no-control-regex
const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;

/**
 * Returns true if `src` is a relative asset path without `..` traversal,
 * UNC prefixes, drive letters, or explicit URL schemes.
 */
export function isSafeRelativeAssetPath(src: string): boolean {
  if (!src || ASCII_CONTROL_RE.test(src)) return false;
  const trimmed = src.trim();
  if (
    !trimmed ||
    /^(https?:|data:|blob:|asset:|file:|tauri:|[a-zA-Z][a-zA-Z0-9+.-]*:)/i.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    /^[a-zA-Z]:[\\/]/.test(trimmed)
  ) {
    return false;
  }
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    // Keep raw string if percent-encoding is malformed
  }
  const segments = decoded.replace(/\\/g, "/").split("/");
  return !segments.some((seg) => seg === "..");
}

/**
 * Normalize a user-entered link target. Preserves in-note `#heading` anchors
 * and safe `assets/...` links, upgrades protocol-relative `//...` to `https:`,
 * and prepends `https://` when no scheme is present.
 */
export function normalizeUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("#")) return trimmed;
  if (
    /^(\.[\\/])?assets[\\/]/i.test(trimmed) &&
    isSafeRelativeAssetPath(trimmed)
  ) {
    return trimmed.replace(/\\/g, "/").replace(/^\.\//, "");
  }
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * Validate and return the canonical URL string if it uses an allowed scheme
 * (`http:`, `https:`, or `mailto:`) with no ASCII control characters, or `null`.
 */
export function getSafeExternalUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed || ASCII_CONTROL_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (["http:", "https:", "mailto:"].includes(parsed.protocol)) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function isAllowedUrlScheme(url: string): boolean {
  return getSafeExternalUrl(url) !== null;
}

/**
 * Flush pending debounced saves across all mounted editors (primary + split pane)
 * with a safety timeout so a stalled network save never blocks closing or switching folders.
 */
export async function flushAllEditors(timeoutMs = 2000): Promise<void> {
  if (typeof window === "undefined") return;
  const promises: Promise<void>[] = [];
  window.dispatchEvent(
    new CustomEvent("flush-editor-save", { detail: { promises } }),
  );
  if (promises.length === 0) return;
  await Promise.race([
    Promise.allSettled(promises),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}
