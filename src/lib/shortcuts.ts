import { isMac } from "./platform";

export type ShortcutActionId =
  | "searchNotes"
  | "commandPalette"
  | "navigateBack"
  | "navigateForward"
  | "toggleSidebar"
  | "openSettings"
  | "openShortcuts"
  | "closeWindow"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "newNote"
  | "todayNote"
  | "duplicateNote"
  | "reloadNote"
  | "findInNote"
  | "findAndReplace"
  | "addLink"
  | "copyExport"
  | "printNote"
  | "toggleSourceMode"
  | "focusMode";

export type CustomShortcuts = Partial<Record<ShortcutActionId, string>>;

export interface ShortcutItem {
  /** Present for customizable actions; omitted for fixed built-in reference entries. */
  id?: ShortcutActionId;
  /** Canonical binding (e.g. "Mod+Shift+F") when customizable, or fixed display keys. */
  keys: string[];
  description: string;
}

export interface ShortcutCategory {
  title: string;
  shortcuts: ShortcutItem[];
}

export interface ShortcutDefinition {
  id: ShortcutActionId;
  category: "Navigation" | "Notes" | "Editor";
  description: string;
  defaultBinding: string;
}

/**
 * Industry-standard defaults using canonical "Mod" (⌘ on macOS, Ctrl on Windows/Linux).
 * - Mod+F: Find in note (and opens Search notes when no note is open)
 * - Mod+Shift+F: Search all notes (VS Code, Obsidian, Notion, Slack)
 * - Mod+Shift+P: Command palette (VS Code, Obsidian, Sublime)
 * - Mod+P: Print / Export PDF (universal desktop convention)
 * - Mod+K: Add / edit link (Google Docs, Notion, Slack, Obsidian)
 */
export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  // Navigation
  {
    id: "searchNotes",
    category: "Navigation",
    description: "Search notes",
    defaultBinding: "Mod+Shift+F",
  },
  {
    id: "commandPalette",
    category: "Navigation",
    description: "Command palette",
    defaultBinding: "Mod+Shift+P",
  },
  {
    id: "navigateBack",
    category: "Navigation",
    description: "Previous note (Back)",
    defaultBinding: isMac ? "Mod+[" : "Alt+ArrowLeft",
  },
  {
    id: "navigateForward",
    category: "Navigation",
    description: "Next note (Forward)",
    defaultBinding: isMac ? "Mod+]" : "Alt+ArrowRight",
  },
  {
    id: "toggleSidebar",
    category: "Navigation",
    description: "Toggle sidebar",
    defaultBinding: "Mod+\\",
  },
  {
    id: "openSettings",
    category: "Navigation",
    description: "Settings",
    defaultBinding: "Mod+,",
  },
  {
    id: "openShortcuts",
    category: "Navigation",
    description: "Keyboard shortcuts",
    defaultBinding: "Mod+/",
  },
  {
    id: "closeWindow",
    category: "Navigation",
    description: "Close window",
    defaultBinding: "Mod+W",
  },
  {
    id: "zoomIn",
    category: "Navigation",
    description: "Zoom in",
    defaultBinding: "Mod+=",
  },
  {
    id: "zoomOut",
    category: "Navigation",
    description: "Zoom out",
    defaultBinding: "Mod+-",
  },
  {
    id: "zoomReset",
    category: "Navigation",
    description: "Reset zoom",
    defaultBinding: "Mod+0",
  },
  // Notes
  {
    id: "newNote",
    category: "Notes",
    description: "New note",
    defaultBinding: "Mod+N",
  },
  {
    id: "todayNote",
    category: "Notes",
    description: "Today's daily note",
    defaultBinding: "Mod+Shift+D",
  },
  {
    id: "duplicateNote",
    category: "Notes",
    description: "Duplicate note",
    defaultBinding: "Mod+D",
  },
  {
    id: "reloadNote",
    category: "Notes",
    description: "Reload note",
    defaultBinding: "Mod+R",
  },
  // Editor
  {
    id: "findInNote",
    category: "Editor",
    description: "Find in note",
    defaultBinding: "Mod+F",
  },
  {
    id: "findAndReplace",
    category: "Editor",
    description: "Find & replace",
    defaultBinding: isMac ? "Mod+Alt+F" : "Mod+H",
  },
  {
    id: "addLink",
    category: "Editor",
    description: "Add / edit link",
    defaultBinding: "Mod+K",
  },
  {
    id: "copyExport",
    category: "Editor",
    description: "Copy & Export",
    defaultBinding: "Mod+Shift+C",
  },
  {
    id: "printNote",
    category: "Editor",
    description: "Print / Export as PDF",
    defaultBinding: "Mod+P",
  },
  {
    id: "toggleSourceMode",
    category: "Editor",
    description: "Markdown source",
    defaultBinding: "Mod+Shift+M",
  },
  {
    id: "focusMode",
    category: "Editor",
    description: "Focus mode",
    defaultBinding: "Mod+Shift+Enter",
  },
];

export const DEFAULT_SHORTCUTS: Record<ShortcutActionId, string> =
  SHORTCUT_DEFINITIONS.reduce(
    (acc, def) => {
      acc[def.id] = def.defaultBinding;
      return acc;
    },
    {} as Record<ShortcutActionId, string>,
  );

export function getShortcutDefinition(
  id: ShortcutActionId,
): ShortcutDefinition | undefined {
  return SHORTCUT_DEFINITIONS.find((d) => d.id === id);
}

/** Resolve active canonical binding for an action (custom override or default). */
export function resolveShortcut(
  id: ShortcutActionId,
  customShortcuts?: CustomShortcuts,
): string {
  const custom = customShortcuts?.[id]?.trim();
  return custom || DEFAULT_SHORTCUTS[id];
}

const KEY_DISPLAY_MAP: Record<string, string> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Space: "Space",
  Enter: "Enter",
  Backspace: "Backspace",
  Delete: "Delete",
  Escape: "Esc",
  Tab: "Tab",
};

/** Split a canonical binding (e.g. "Mod+Shift+F") into platform display keycaps. */
export function formatShortcutParts(
  binding: string,
  mac: boolean = isMac,
): string[] {
  if (!binding) return [];
  return binding.split("+").map((token) => {
    switch (token) {
      case "Mod":
        return mac ? "⌘" : "Ctrl";
      case "Ctrl":
        return mac ? "⌃" : "Ctrl";
      case "Alt":
        return mac ? "⌥" : "Alt";
      case "Shift":
        return mac ? "⇧" : "Shift";
      default:
        return KEY_DISPLAY_MAP[token] ?? token;
    }
  });
}

/** Format a canonical binding as a single compact label (e.g. "⌘⇧F" or "Ctrl+Shift+F"). */
export function formatShortcutLabel(
  binding: string,
  mac: boolean = isMac,
): string {
  const parts = formatShortcutParts(binding, mac);
  if (mac) {
    // Keep a space before multi-character key names like "Space" or "Enter" on macOS
    return parts.reduce((acc, part, idx) => {
      if (idx === 0) return part;
      const needsGap = part.length > 1 && acc.length > 0;
      return needsGap ? `${acc} ${part}` : `${acc}${part}`;
    }, "");
  }
  return parts.join("+");
}

interface ParsedBinding {
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string; // canonical key token (e.g. "F", "Space", "ArrowLeft", ",", "/")
}

export function parseBinding(binding: string): ParsedBinding | null {
  const parts = binding
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  let mod = false;
  let ctrl = false;
  let alt = false;
  let shift = false;
  let key = "";

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod") mod = true;
    else if (lower === "ctrl") ctrl = true;
    else if (lower === "alt") alt = true;
    else if (lower === "shift") shift = true;
    else key = part;
  }

  if (!key) return null;
  return { mod, ctrl, alt, shift, key };
}

/** Normalize a KeyboardEvent's non-modifier key into our canonical token. */
function normalizeEventKey(e: KeyboardEvent): string | null {
  const raw = e.key;
  if (
    raw === "Control" ||
    raw === "Meta" ||
    raw === "Alt" ||
    raw === "AltGraph" ||
    raw === "Shift" ||
    raw === "OS" ||
    raw === "Dead" ||
    raw === "Process" ||
    raw === "Unidentified"
  ) {
    return null;
  }

  // Spacebar
  if (raw === " " || e.code === "Space") return "Space";

  // Named navigation/action keys
  if (
    raw === "Enter" ||
    raw === "Backspace" ||
    raw === "Delete" ||
    raw === "Tab" ||
    raw === "Escape" ||
    raw.startsWith("Arrow") ||
    /^F([1-9]|1[0-2])$/.test(raw)
  ) {
    return raw;
  }

  // On macOS, holding Option mutates e.key into symbols (e.g. Option+F => "ƒ").
  // Fall back to physical e.code for letters/digits when Alt is pressed.
  if (e.altKey && /^Key[A-Z]$/.test(e.code)) {
    return e.code.slice(3);
  }
  if (e.altKey && /^Digit[0-9]$/.test(e.code)) {
    return e.code.slice(5);
  }

  // Single printable characters
  if (raw.length === 1) {
    // Normalize shifted zoom keys
    if (raw === "+") return "=";
    if (raw === "_") return "-";
    return raw.toUpperCase();
  }

  return raw;
}

/** Check whether a KeyboardEvent matches a canonical shortcut binding. */
export function matchesShortcut(
  e: KeyboardEvent,
  binding: string,
  mac: boolean = isMac,
): boolean {
  const parsed = parseBinding(binding);
  if (!parsed) return false;

  const expectedMeta = mac ? parsed.mod : false;
  const expectedCtrl = mac ? parsed.ctrl : parsed.mod || parsed.ctrl;

  if (e.metaKey !== expectedMeta) return false;
  if (e.ctrlKey !== expectedCtrl) return false;
  if (e.altKey !== parsed.alt) return false;

  // For "=" / "-" zoom keys without explicit Shift, keyboards often require Shift for "+" (e.g. Ctrl+Shift+=)
  const allowShiftForZoom =
    !parsed.shift &&
    ((parsed.key === "=" && (e.key === "+" || e.key === "=")) ||
      (parsed.key === "-" && (e.key === "_" || e.key === "-")));
  if (!allowShiftForZoom && e.shiftKey !== parsed.shift) {
    return false;
  }

  const eventKey = normalizeEventKey(e);
  if (!eventKey) return false;

  return eventKey.toUpperCase() === parsed.key.toUpperCase();
}

/**
 * Record a canonical shortcut string from a live KeyboardEvent.
 * Returns:
 * - canonical binding string (e.g. "Mod+Space", "Mod+Shift+F")
 * - null if the event is only a modifier key or invalid (e.g. bare letter without modifier)
 */
export function recordShortcutFromEvent(
  e: KeyboardEvent,
  mac: boolean = isMac,
): string | null {
  const key = normalizeEventKey(e);
  if (!key || key === "Escape") return null;

  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(key);
  const hasMod = mac ? e.metaKey : e.ctrlKey;
  const hasCtrl = mac ? e.ctrlKey : false;
  const hasAlt = e.altKey;
  const hasShift = e.shiftKey;

  // Require at least one non-Shift modifier (Mod, Ctrl, or Alt) unless it's F1-F12,
  // so users never accidentally override normal typing keys.
  if (!isFunctionKey && !hasMod && !hasCtrl && !hasAlt) {
    return null;
  }

  const parts: string[] = [];
  if (hasMod) parts.push("Mod");
  if (hasCtrl) parts.push("Ctrl");
  if (hasAlt) parts.push("Alt");
  if (hasShift) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

/** Returns another action ID that already uses the same binding, or null. */
export function findShortcutConflict(
  actionId: ShortcutActionId,
  binding: string,
  customShortcuts?: CustomShortcuts,
  mac: boolean = isMac,
): ShortcutActionId | null {
  const target = parseBinding(binding);
  if (!target) return null;
  const targetMeta = mac ? target.mod : false;
  const targetCtrl = mac ? target.ctrl : target.mod || target.ctrl;
  const targetKey = target.key.toUpperCase();

  for (const def of SHORTCUT_DEFINITIONS) {
    if (def.id === actionId) continue;
    const active = parseBinding(resolveShortcut(def.id, customShortcuts));
    if (!active) continue;
    const activeMeta = mac ? active.mod : false;
    const activeCtrl = mac ? active.ctrl : active.mod || active.ctrl;
    if (
      activeMeta === targetMeta &&
      activeCtrl === targetCtrl &&
      active.alt === target.alt &&
      active.shift === target.shift &&
      active.key.toUpperCase() === targetKey
    ) {
      return def.id;
    }
  }
  return null;
}

/** Build categorized shortcut lists (mixing customizable actions + built-in reference rows). */
export function buildShortcutCategories(
  customShortcuts?: CustomShortcuts,
  mac: boolean = isMac,
): ShortcutCategory[] {
  const makeCustomizable = (category: ShortcutDefinition["category"]): ShortcutItem[] =>
    SHORTCUT_DEFINITIONS.filter((d) => d.category === category).map((d) => ({
      id: d.id,
      keys: formatShortcutParts(resolveShortcut(d.id, customShortcuts), mac),
      description: d.description,
    }));

  const modKey = mac ? "⌘" : "Ctrl";
  const shiftKey = mac ? "⇧" : "Shift";

  return [
    {
      title: "Navigation",
      shortcuts: makeCustomizable("Navigation"),
    },
    {
      title: "Notes",
      shortcuts: [
        ...makeCustomizable("Notes"),
        { keys: ["Delete"], description: "Delete note" },
        { keys: [modKey, "Backspace"], description: "Delete note (alt)" },
        { keys: ["↑", "↓"], description: "Navigate notes" },
        { keys: ["Enter"], description: "Focus editor" },
        { keys: ["Esc"], description: "Back to note list" },
      ],
    },
    {
      title: "Editor",
      shortcuts: [
        ...makeCustomizable("Editor"),
        { keys: [modKey, "B"], description: "Bold" },
        { keys: [modKey, "I"], description: "Italic" },
        { keys: [modKey, shiftKey, "H"], description: "Highlight" },
        { keys: [modKey, "Enter"], description: "Exit callout / toggle" },
        { keys: ["/"], description: "Slash commands" },
      ],
    },
    {
      title: "Markdown Syntax",
      shortcuts: [
        { keys: ["#"], description: "Heading 1" },
        { keys: ["##"], description: "Heading 2" },
        { keys: ["###"], description: "Heading 3" },
        { keys: ["**bold**"], description: "Bold text" },
        { keys: ["*italic*"], description: "Italic text" },
        { keys: ["~~text~~"], description: "Strikethrough" },
        { keys: ["==text=="], description: "Highlight" },
        { keys: ["-"], description: "Bullet list" },
        { keys: ["1."], description: "Numbered list" },
        { keys: ["- [ ]"], description: "Task list" },
        { keys: [">"], description: "Blockquote" },
        { keys: ["> [!NOTE]"], description: "Callout block" },
        { keys: ["<details>"], description: "Toggle block" },
        { keys: ["`code`"], description: "Inline code" },
        { keys: ["```"], description: "Code block" },
        { keys: ["---"], description: "Horizontal rule" },
        { keys: ["[text](url)"], description: "Link" },
        { keys: ["[[Note]]"], description: "Wikilink" },
        { keys: ["![alt](url)"], description: "Image" },
        { keys: ["| | |"], description: "Table" },
      ],
    },
  ];
}
