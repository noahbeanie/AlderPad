import { invoke } from "@tauri-apps/api/core";

export interface NoteTemplate {
  id: string;
  name: string;
  content: string;
}

function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatDateOffset(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return formatLocalDate(date);
}

export function formatToday(): string {
  return formatDateOffset(0);
}

export function formatTomorrow(): string {
  return formatDateOffset(1);
}

export function formatYesterday(): string {
  return formatDateOffset(-1);
}

export function formatNow(): string {
  const now = new Date();
  return now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatDateTimeStamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${formatLocalDate(now)} ${hh}:${mm}`;
}

export function renderTemplateContent(raw: string): string {
  return raw
    .replace(/\{\{date\}\}/gi, formatToday())
    .replace(/\{\{time\}\}/gi, formatNow());
}

export async function loadAllTemplates(): Promise<NoteTemplate[]> {
  try {
    return await invoke<NoteTemplate[]>("list_templates");
  } catch (err) {
    console.error("Failed to load templates:", err);
    return [];
  }
}

export async function readTemplate(id: string): Promise<NoteTemplate> {
  return invoke<NoteTemplate>("read_template", { id });
}

export async function saveTemplate(
  name: string,
  content: string,
  previousId?: string,
): Promise<NoteTemplate> {
  return invoke<NoteTemplate>("save_template", {
    name,
    content,
    previousId: previousId ?? null,
  });
}

export async function deleteTemplate(id: string): Promise<void> {
  await invoke("delete_template", { id });
}

export async function openTemplatesFolder(): Promise<void> {
  await invoke("open_templates_folder");
}

export function getTemplatePreview(content: string): string {
  let body = content.replace(/\r\n/g, "\n");
  if (body.startsWith("---\n")) {
    const endIdx = body.indexOf("\n---\n", 3);
    if (endIdx !== -1) {
      body = body.slice(endIdx + 5);
    } else if (body.endsWith("\n---")) {
      return "Blank template";
    }
  }
  for (const raw of body.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("# ")) continue;
    const cleaned = trimmed
      .replace(/^[-*+>\s#]+/, "")
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .trim();
    if (cleaned.length > 0) {
      return cleaned.slice(0, 80);
    }
  }
  return "Blank template";
}
