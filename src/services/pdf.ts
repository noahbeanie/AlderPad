import type { Editor } from "@tiptap/react";
import { save } from "@tauri-apps/plugin-dialog";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import { plainTextFromMarkdown } from "../lib/plainText";

function isRelativeAssetPath(src: string): boolean {
  if (!src) return false;
  return !(
    /^(https?:|data:|blob:|asset:|file:|tauri:)/i.test(src) ||
    src.startsWith("/") ||
    /^[a-zA-Z]:[\\/]/.test(src)
  );
}

async function embedLocalImagesInHtml(html: string): Promise<string> {
  if (typeof DOMParser === "undefined") return html;
  let notesFolder: string | null = null;
  try {
    notesFolder = await invoke<string | null>("get_notes_folder");
  } catch {
    return html;
  }
  if (!notesFolder) return html;

  const doc = new DOMParser().parseFromString(html, "text/html");
  const imgs = Array.from(doc.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.getAttribute("src") || "";
      if (!isRelativeAssetPath(src)) return;
      try {
        const cleanRelative = src.replace(/^\.[\\/]/, "");
        const absPath = await join(notesFolder!, cleanRelative);
        const assetUrl = convertFileSrc(absPath);
        const resp = await fetch(assetUrl);
        if (!resp.ok) return;
        const blob = await resp.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        if (dataUrl) {
          img.setAttribute("src", dataUrl);
        }
      } catch {
        // Keep original relative src if embedding fails
      }
    }),
  );
  return doc.body.innerHTML;
}

export async function downloadPdf(
  editor: Editor,
  _noteTitle: string,
): Promise<void> {
  if (!editor) throw new Error("Editor not available");
  window.print();
}

export async function copyAsRichText(
  editor: Editor,
  markdown: string,
): Promise<void> {
  const html = await embedLocalImagesInHtml(editor.getHTML());
  const plain = plainTextFromMarkdown(markdown);

  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === "function" &&
    typeof ClipboardItem !== "undefined"
  ) {
    try {
      const item = new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([plain], { type: "text/plain" }),
      });
      await navigator.clipboard.write([item]);
      return;
    } catch {
      // Fallback below if webview blocks ClipboardItem
    }
  }

  // Fallback via hidden contenteditable copy so Slack/Teams/Docs still get rich HTML
  const container = document.createElement("div");
  container.innerHTML = html;
  container.style.position = "fixed";
  container.style.left = "-9999px";
  container.style.opacity = "0";
  document.body.appendChild(container);
  try {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(container);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const ok = document.execCommand("copy");
    selection?.removeAllRanges();
    if (!ok) {
      await invoke("copy_to_clipboard", { text: plain });
    }
  } finally {
    document.body.removeChild(container);
  }
}

export async function downloadHtml(
  editor: Editor,
  noteTitle: string,
): Promise<boolean> {
  const sanitizedTitle = sanitizeFilename(noteTitle);
  const filePath = await save({
    defaultPath: `${sanitizedTitle}.html`,
    filters: [{ name: "HTML Document", extensions: ["html"] }],
  });

  if (!filePath) return false;

  const rawBodyHtml = editor.getHTML();
  const bodyHtml = await embedLocalImagesInHtml(rawBodyHtml);
  const escapedTitle = noteTitle
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const fullHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapedTitle}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      max-width: 760px;
      margin: 2.5rem auto;
      padding: 0 1.5rem;
      line-height: 1.65;
      color: #22201c;
      background: #fcfbf7;
    }
    h1, h2, h3, h4 { line-height: 1.25; margin-top: 1.4em; }
    a { color: #3d6347; }
    code { background: rgba(45,42,36,0.07); padding: 0.15em 0.35em; border-radius: 4px; font-size: 0.9em; }
    pre { background: rgba(45,42,36,0.06); padding: 1rem; border-radius: 8px; overflow-x: auto; }
    pre code { background: transparent; padding: 0; }
    blockquote { border-left: 3px solid #3d6347; margin: 1em 0; padding: 0.25rem 1rem; color: #575248; }
    .alderpad-callout { border: 1px solid rgba(45,42,36,0.12); border-left: 3px solid #3d6347; border-radius: 8px; padding: 0.75rem 1rem; margin: 1em 0; background: #f4f1ea; }
    .alderpad-callout::before { content: attr(data-callout-type); display: block; font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #575248; margin-bottom: 0.35rem; }
    .alderpad-callout[data-callout-type="warning"] { border-left-color: #c78b2f; }
    .alderpad-callout[data-callout-type="info"] { border-left-color: #4b7399; }
    .alderpad-callout[data-callout-type="tip"] { border-left-color: #3d7a53; }
    .alderpad-callout > :first-child { margin-top: 0; }
    .alderpad-callout > :last-child { margin-bottom: 0; }
    mark, mark[data-highlight] { background: rgba(234,189,86,0.38); padding: 0.05em 0.2em; border-radius: 3px; color: inherit; }
    ul[data-type="taskList"] { list-style: none; padding-left: 0; }
    ul[data-type="taskList"] li { display: flex; align-items: flex-start; gap: 0.5rem; margin: 0.25em 0; }
    ul[data-type="taskList"] li > label { display: flex; align-items: center; padding-top: 0.25em; }
    ul[data-type="taskList"] li > div > p { margin: 0; }
    ul[data-type="taskList"] li[data-checked="true"] > div { text-decoration: line-through; opacity: 0.65; }
    ul[data-type="taskList"] ul[data-type="taskList"] { padding-left: 1.5rem; }
    span[data-wikilink] { color: #3d6347; border-bottom: 1px dashed rgba(61,99,71,0.5); }
    table { border-collapse: collapse; width: 100%; margin: 1em 0; }
    th, td { border: 1px solid rgba(45,42,36,0.16); padding: 0.5rem 0.75rem; text-align: left; }
    th { background: rgba(45,42,36,0.05); }
    img { max-width: 100%; height: auto; border-radius: 6px; }
    details { border: 1px solid rgba(45,42,36,0.12); border-radius: 6px; padding: 0.5rem 0.85rem; margin: 0.75em 0; background: #faf8f3; }
    details > summary { font-weight: 600; cursor: pointer; }
    .alderpad-toggle-body { margin-top: 0.5rem; padding-left: 0.5rem; }
  </style>
</head>
<body>
${bodyHtml}
</body>
</html>
`;

  const encoder = new TextEncoder();
  const uint8Array = encoder.encode(fullHtml);
  await invoke("write_file", {
    path: filePath,
    contents: Array.from(uint8Array),
  });

  return true;
}

export async function downloadMarkdown(
  markdown: string,
  noteTitle: string,
): Promise<boolean> {
  const sanitizedTitle = sanitizeFilename(noteTitle);

  const filePath = await save({
    defaultPath: `${sanitizedTitle}.md`,
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });

  if (!filePath) return false;

  const encoder = new TextEncoder();
  const uint8Array = encoder.encode(markdown);
  await invoke("write_file", {
    path: filePath,
    contents: Array.from(uint8Array),
  });

  return true;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[/\\?%*:|"<>]/g, "-").trim() || "note";
}
