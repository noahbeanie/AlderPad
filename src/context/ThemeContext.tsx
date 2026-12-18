import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { getSettings, patchSettings, updateSettings } from "../services/notes";
import { SIDEBAR_MIN_PX, SIDEBAR_MAX_PX } from "../lib/sidebar";
import {
  DEFAULT_SHORTCUTS,
  formatShortcutLabel,
  formatShortcutParts,
  resolveShortcut,
  type CustomShortcuts,
  type ShortcutActionId,
} from "../lib/shortcuts";
import type {
  ThemeSettings,
  NoteSortOrder,
  EditorFontSettings,
  FontFamily,
  TextDirection,
  EditorWidth,
  CustomColors,
  ThemeColorKey,
} from "../types/note";

type ThemeMode = "light" | "dark" | "system";

// Font family CSS values
const fontFamilyMap: Record<FontFamily, string> = {
  "system-sans":
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  serif: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  monospace:
    "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Monaco, 'Courier New', monospace",
};

// Editor width CSS values for presets
const editorWidthMap: Record<Exclude<EditorWidth, "custom">, string> = {
  narrow: "36rem",
  normal: "48rem",
  wide: "64rem",
  full: "100%",
};

// Default custom width in px
const DEFAULT_CUSTOM_WIDTH_PX = 768;

// Default editor font settings (simplified)
const defaultEditorFontSettings: Required<EditorFontSettings> = {
  baseFontFamily: "system-sans",
  baseFontSize: 15,
  boldWeight: 600,
  lineHeight: 1.6,
};

// Default theme colors — Warm Alder (must match App.css :root / .dark values)
const defaultThemeColors: Record<"light" | "dark", Record<ThemeColorKey, string>> = {
  light: {
    bg: "#fcfbf7",
    "bg-secondary": "#f4f1ea",
    "bg-muted": "rgba(45, 42, 36, 0.06)",
    "bg-emphasis": "rgba(45, 42, 36, 0.1)",
    text: "#22201c",
    "text-muted": "#686257",
    border: "rgba(45, 42, 36, 0.1)",
    accent: "#3d6347",
    selection: "rgba(61, 99, 71, 0.22)",
  },
  dark: {
    bg: "#181714",
    "bg-secondary": "#12110f",
    "bg-muted": "rgba(244, 241, 234, 0.065)",
    "bg-emphasis": "rgba(244, 241, 234, 0.11)",
    text: "#f3efe6",
    "text-muted": "#a69f92",
    border: "rgba(244, 241, 234, 0.1)",
    accent: "#7da886",
    selection: "rgba(125, 168, 134, 0.28)",
  },
};

export { defaultThemeColors };

// Normalize any CSS color string (hex, rgb(), rgba(), hsl(), named) to an RGB
// triple by letting the browser parse it via getComputedStyle.
function parseCssColorToRgb(value: string): [number, number, number] | null {
  if (typeof document === "undefined") return null;
  const probe = document.createElement("div");
  probe.style.color = value;
  probe.style.display = "none";
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  document.body.removeChild(probe);
  const match = computed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

interface ThemeContextType {
  theme: ThemeMode;
  resolvedTheme: "light" | "dark";
  setTheme: (theme: ThemeMode) => void;
  cycleTheme: () => void;
  editorFontSettings: Required<EditorFontSettings>;
  setEditorFontSetting: <K extends keyof EditorFontSettings>(
    key: K,
    value: EditorFontSettings[K]
  ) => void;
  resetEditorFontSettings: () => void;
  reloadSettings: () => Promise<void>;
  textDirection: TextDirection;
  setTextDirection: (dir: TextDirection) => void;
  noteSortOrder: NoteSortOrder;
  setNoteSortOrder: (order: NoteSortOrder) => Promise<void>;
  spellCheck: boolean;
  setSpellCheck: (enabled: boolean) => Promise<void>;
  editorWidth: EditorWidth;
  setEditorWidth: (width: EditorWidth) => void;
  interfaceZoom: number;
  setInterfaceZoom: (zoomOrUpdater: number | ((prev: number) => number)) => void;
  customEditorWidthPx: number;
  setCustomEditorWidthPx: (px: number) => void;
  setEditorMaxWidthLive: (value: string) => void;
  sidebarWidthPx: number | null;
  setSidebarWidthPx: (px: number | null) => void;
  setSidebarWidthLive: (px: number) => void;
  customColorsLight: CustomColors;
  customColorsDark: CustomColors;
  setCustomColor: (mode: "light" | "dark", key: ThemeColorKey, value: string) => void;
  resetCustomColor: (mode: "light" | "dark", key: ThemeColorKey) => void;
  resetAllCustomColors: (mode: "light" | "dark") => void;
  customShortcuts: CustomShortcuts;
  setCustomShortcut: (actionId: ShortcutActionId, binding: string) => void;
  resetCustomShortcut: (actionId: ShortcutActionId) => void;
  resetAllShortcuts: () => void;
}

const ThemeContext = createContext<ThemeContextType | null>(null);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}

export function useShortcuts() {
  const {
    customShortcuts,
    setCustomShortcut,
    resetCustomShortcut,
    resetAllShortcuts,
  } = useTheme();

  const getShortcut = useCallback(
    (actionId: ShortcutActionId) => resolveShortcut(actionId, customShortcuts),
    [customShortcuts],
  );

  const getShortcutLabel = useCallback(
    (actionId: ShortcutActionId) =>
      formatShortcutLabel(resolveShortcut(actionId, customShortcuts)),
    [customShortcuts],
  );

  const getShortcutParts = useCallback(
    (actionId: ShortcutActionId) =>
      formatShortcutParts(resolveShortcut(actionId, customShortcuts)),
    [customShortcuts],
  );

  return {
    customShortcuts,
    getShortcut,
    getShortcutLabel,
    getShortcutParts,
    setCustomShortcut,
    resetCustomShortcut,
    resetAllShortcuts,
  };
}

interface ThemeProviderProps {
  children: ReactNode;
}

// Apply editor font CSS variables (with computed values)
function applyFontCSSVariables(fonts: Required<EditorFontSettings>) {
  const root = document.documentElement;
  const fontFamily = fontFamilyMap[fonts.baseFontFamily];
  const baseSize = fonts.baseFontSize;
  const boldWeight = fonts.boldWeight;
  const lineHeight = fonts.lineHeight;

  // Base font settings
  root.style.setProperty("--editor-font-family", fontFamily);
  root.style.setProperty("--editor-base-font-size", `${baseSize}px`);
  root.style.setProperty("--editor-bold-weight", String(boldWeight));
  root.style.setProperty("--editor-line-height", String(lineHeight));

  // Computed header sizes (based on base)
  root.style.setProperty("--editor-h1-size", `${baseSize * 2.25}px`);
  root.style.setProperty("--editor-h2-size", `${baseSize * 1.75}px`);
  root.style.setProperty("--editor-h3-size", `${baseSize * 1.5}px`);
  root.style.setProperty("--editor-h4-size", `${baseSize * 1.25}px`);
  root.style.setProperty("--editor-h5-size", `${baseSize}px`);
  root.style.setProperty("--editor-h6-size", `${baseSize}px`);

  // Fixed value for paragraph spacing
  root.style.setProperty("--editor-paragraph-spacing", "0.875em");
}

// Apply editor layout width CSS variables
function applyLayoutCSSVariables(
  width: EditorWidth,
  customWidthPx?: number
) {
  const root = document.documentElement;
  if (width === "custom" && customWidthPx) {
    root.style.setProperty("--editor-max-width", `${customWidthPx}px`);
  } else if (width !== "custom") {
    root.style.setProperty("--editor-max-width", editorWidthMap[width]);
  }
}

function isTextDirection(value: unknown): value is TextDirection {
  return value === "auto" || value === "ltr" || value === "rtl";
}

function isNoteSortOrder(value: unknown): value is NoteSortOrder {
  return (
    value === "custom" ||
    value === "modified" ||
    value === "title" ||
    value === "created"
  );
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  const [theme, setThemeState] = useState<ThemeMode>("system");
  const [editorFontSettings, setEditorFontSettings] = useState<
    Required<EditorFontSettings>
  >(defaultEditorFontSettings);
  const [textDirection, setTextDirectionState] = useState<TextDirection>("auto");
  const [noteSortOrder, setNoteSortOrderState] =
    useState<NoteSortOrder>("custom");
  const [spellCheck, setSpellCheckState] = useState<boolean>(true);
  const [editorWidth, setEditorWidthState] = useState<EditorWidth>("normal");
  const [interfaceZoom, setInterfaceZoomState] = useState(1.0);
  const [customEditorWidthPx, setCustomEditorWidthPxState] = useState<number>(
    DEFAULT_CUSTOM_WIDTH_PX
  );
  const [sidebarWidthPx, setSidebarWidthPxState] = useState<number | null>(null);
  const [customColorsLight, setCustomColorsLightState] = useState<CustomColors>({});
  const [customColorsDark, setCustomColorsDarkState] = useState<CustomColors>({});
  const [customShortcuts, setCustomShortcutsState] = useState<CustomShortcuts>({});
  const [isInitialized, setIsInitialized] = useState(false);
  const skipNextZoomPersistRef = useRef(false);
  const interfaceZoomRef = useRef(interfaceZoom);
  interfaceZoomRef.current = interfaceZoom;

  const [systemTheme, setSystemTheme] = useState<"light" | "dark">(() => {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  });

  // Function to load settings from backend — always resets unspecified fields to defaults
  // so switching folders never leaks the previous folder's theme/layout/colors
  const loadSettingsFromBackend = useCallback(async () => {
    try {
      const settings = await getSettings();

      const mode = settings.theme?.mode as ThemeMode | undefined;
      setThemeState(
        mode === "light" || mode === "dark" || mode === "system"
          ? mode
          : "system",
      );

      if (settings.editorFont) {
        const fontSettings = Object.fromEntries(
          Object.entries(settings.editorFont).filter(([, v]) => v != null),
        ) as Partial<EditorFontSettings>;
        setEditorFontSettings({
          ...defaultEditorFontSettings,
          ...fontSettings,
        });
      } else {
        setEditorFontSettings(defaultEditorFontSettings);
      }

      setTextDirectionState(
        isTextDirection(settings.textDirection)
          ? settings.textDirection
          : "auto",
      );

      setEditorWidthState(
        settings.editorWidth === "narrow" ||
          settings.editorWidth === "normal" ||
          settings.editorWidth === "wide" ||
          settings.editorWidth === "full" ||
          settings.editorWidth === "custom"
          ? settings.editorWidth
          : "normal",
      );

      const nextZoom =
        typeof settings.interfaceZoom === "number" &&
        settings.interfaceZoom >= 0.7 &&
        settings.interfaceZoom <= 1.5
          ? settings.interfaceZoom
          : 1.0;
      if (nextZoom !== interfaceZoomRef.current) {
        skipNextZoomPersistRef.current = true;
      }
      interfaceZoomRef.current = nextZoom;
      setInterfaceZoomState(nextZoom);

      setCustomEditorWidthPxState(
        typeof settings.customEditorWidthPx === "number" &&
          settings.customEditorWidthPx >= 480
          ? settings.customEditorWidthPx
          : DEFAULT_CUSTOM_WIDTH_PX,
      );

      setSidebarWidthPxState(
        typeof settings.sidebarWidthPx === "number" &&
          settings.sidebarWidthPx >= SIDEBAR_MIN_PX &&
          settings.sidebarWidthPx <= SIDEBAR_MAX_PX
          ? settings.sidebarWidthPx
          : null,
      );

      setCustomColorsLightState(settings.customColorsLight ?? {});
      setCustomColorsDarkState(settings.customColorsDark ?? {});
      setCustomShortcutsState(settings.customShortcuts ?? {});
      setNoteSortOrderState(
        isNoteSortOrder(settings.noteSortOrder)
          ? settings.noteSortOrder
          : "custom",
      );
      setSpellCheckState(settings.spellCheck !== false);
    } catch {
      // If settings can't be loaded, use defaults
    }
  }, []);

  // Reload settings from backend (exposed to context consumers)
  const reloadSettings = useCallback(async () => {
    await loadSettingsFromBackend();
  }, [loadSettingsFromBackend]);

  // Load settings from backend on mount
  useEffect(() => {
    loadSettingsFromBackend().finally(() => {
      setIsInitialized(true);
    });
  }, [loadSettingsFromBackend]);

  // Listen for system theme changes
  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? "dark" : "light");
    };
    mediaQuery.addEventListener("change", handler);
    return () => mediaQuery.removeEventListener("change", handler);
  }, []);

  // Resolve the actual theme to use
  const resolvedTheme = theme === "system" ? systemTheme : theme;

  // Apply theme to document (just toggle dark class)
  useEffect(() => {
    const root = document.documentElement;
    if (resolvedTheme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [resolvedTheme]);

  // Save theme mode to backend
  const saveThemeSettings = useCallback(async (newMode: ThemeMode) => {
    try {
      const settings = await getSettings();
      const themeSettings: ThemeSettings = {
        mode: newMode,
      };
      await updateSettings({
        ...settings,
        theme: themeSettings,
      });
    } catch (error) {
      console.error("Failed to save theme settings:", error);
    }
  }, []);

  const setTheme = useCallback(
    (newTheme: ThemeMode) => {
      setThemeState(newTheme);
      saveThemeSettings(newTheme);
    },
    [saveThemeSettings]
  );

  const cycleTheme = useCallback(() => {
    const order: ThemeMode[] = ["light", "dark", "system"];
    const currentIndex = order.indexOf(theme);
    const nextIndex = (currentIndex + 1) % order.length;
    setTheme(order[nextIndex]);
  }, [theme, setTheme]);

  // Apply font CSS variables whenever font settings change
  useEffect(() => {
    applyFontCSSVariables(editorFontSettings);
  }, [editorFontSettings]);

  // Apply layout CSS variables whenever width changes
  useEffect(() => {
    applyLayoutCSSVariables(editorWidth, customEditorWidthPx);
  }, [editorWidth, customEditorWidthPx]);

  // Apply sidebar width CSS variable whenever it changes (null = no override, fallback to 16rem)
  useEffect(() => {
    if (sidebarWidthPx === null) {
      document.documentElement.style.removeProperty("--sidebar-width");
    } else {
      document.documentElement.style.setProperty("--sidebar-width", `${sidebarWidthPx}px`);
    }
  }, [sidebarWidthPx]);

  // Apply interface zoom whenever it changes (suppress transitions during zoom)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("zoom-no-transition");
    root.style.zoom = String(interfaceZoom);
    const raf = requestAnimationFrame(() => {
      root.classList.remove("zoom-no-transition");
    });
    return () => cancelAnimationFrame(raf);
  }, [interfaceZoom]);

  // Save font settings to backend
  const saveFontSettings = useCallback(
    async (newFontSettings: Required<EditorFontSettings>) => {
      try {
        const settings = await getSettings();
        await updateSettings({
          ...settings,
          editorFont: newFontSettings,
        });
      } catch (error) {
        console.error("Failed to save font settings:", error);
      }
    },
    []
  );

  // Update a single font setting
  const setEditorFontSetting = useCallback(
    <K extends keyof EditorFontSettings>(
      key: K,
      value: EditorFontSettings[K]
    ) => {
      setEditorFontSettings((prev) => {
        const updated = { ...prev, [key]: value };
        saveFontSettings(updated);
        return updated;
      });
    },
    [saveFontSettings]
  );

  // Reset typography & layout settings to defaults without wiping custom theme colors
  const resetEditorFontSettings = useCallback(async () => {
    setEditorFontSettings(defaultEditorFontSettings);
    setTextDirectionState("auto");
    setEditorWidthState("normal");
    if (interfaceZoomRef.current !== 1.0) {
      skipNextZoomPersistRef.current = true;
    }
    interfaceZoomRef.current = 1.0;
    setInterfaceZoomState(1.0);
    setCustomEditorWidthPxState(DEFAULT_CUSTOM_WIDTH_PX);
    try {
      const settings = await getSettings();
      await updateSettings({
        ...settings,
        editorFont: defaultEditorFontSettings,
        textDirection: "auto",
        editorWidth: "normal",
        interfaceZoom: 1.0,
        customEditorWidthPx: undefined,
      });
    } catch (error) {
      console.error("Failed to reset editor settings:", error);
    }
  }, []);

  // Save and set text direction
  const setTextDirection = useCallback(async (dir: TextDirection) => {
    setTextDirectionState(dir);
    try {
      const settings = await getSettings();
      await updateSettings({ ...settings, textDirection: dir });
    } catch (error) {
      console.error("Failed to save text direction:", error);
    }
  }, []);

  // Save and set sidebar note sort order
  const setNoteSortOrder = useCallback(async (order: NoteSortOrder) => {
    setNoteSortOrderState(order);
    try {
      await patchSettings((settings) => ({ ...settings, noteSortOrder: order }));
    } catch (error) {
      console.error("Failed to save note sort order:", error);
    }
  }, []);

  // Save and set editor spellcheck preference
  const setSpellCheck = useCallback(async (enabled: boolean) => {
    setSpellCheckState(enabled);
    try {
      await patchSettings((settings) => ({ ...settings, spellCheck: enabled }));
    } catch (error) {
      console.error("Failed to save spellcheck setting:", error);
    }
  }, []);

  // Save and set editor width
  const setEditorWidth = useCallback(async (width: EditorWidth) => {
    setEditorWidthState(width);
    try {
      const settings = await getSettings();
      await updateSettings({ ...settings, editorWidth: width });
    } catch (error) {
      console.error("Failed to save editor width:", error);
    }
  }, []);

  // Save and set interface zoom (accepts absolute value or updater function)
  const setInterfaceZoom = useCallback(
    (zoomOrUpdater: number | ((prev: number) => number)) => {
      setInterfaceZoomState((prev) => {
        const raw =
          typeof zoomOrUpdater === "function"
            ? zoomOrUpdater(prev)
            : zoomOrUpdater;
        return Math.round(Math.min(Math.max(raw, 0.7), 1.5) * 20) / 20;
      });
    },
    [],
  );

  // Persist interface zoom changes to backend
  useEffect(() => {
    if (!isInitialized) return;
    if (skipNextZoomPersistRef.current) {
      skipNextZoomPersistRef.current = false;
      return;
    }
    getSettings()
      .then((settings) =>
        updateSettings({ ...settings, interfaceZoom }),
      )
      .catch((error) =>
        console.error("Failed to save interface zoom:", error),
      );
  }, [interfaceZoom, isInitialized]);

  // Set custom width in px (clamped & rounded to valid Rust u32, serialized via patchSettings)
  const setCustomEditorWidthPx = useCallback(async (px: number) => {
    const safePx = Math.max(480, Math.min(2400, Math.round(px)));
    setEditorWidthState("custom");
    setCustomEditorWidthPxState(safePx);
    try {
      await patchSettings((settings) => ({
        ...settings,
        editorWidth: "custom",
        customEditorWidthPx: safePx,
      }));
    } catch (error) {
      console.error("Failed to save custom editor width:", error);
    }
  }, []);

  /**
   * Persists the clamped sidebar width to settings.
   * Pass `null` to remove the override and fall back to the CSS default.
   */
  const setSidebarWidthPx = useCallback(async (px: number | null) => {
    if (px === null) {
      setSidebarWidthPxState(null);
      try {
        const settings = await getSettings();
        await updateSettings({ ...settings, sidebarWidthPx: undefined });
      } catch (error) {
        console.error("Failed to reset sidebar width:", error);
      }
    } else {
      const clamped = Math.round(Math.min(Math.max(px, SIDEBAR_MIN_PX), SIDEBAR_MAX_PX));
      setSidebarWidthPxState(clamped);
      try {
        const settings = await getSettings();
        await updateSettings({ ...settings, sidebarWidthPx: clamped });
      } catch (error) {
        console.error("Failed to save sidebar width:", error);
      }
    }
  }, []);

  // Apply custom color CSS variable overrides whenever theme or colors change
  useEffect(() => {
    const root = document.documentElement;
    const activeColors = resolvedTheme === "dark" ? customColorsDark : customColorsLight;
    const defaults = defaultThemeColors[resolvedTheme];
    const keys: ThemeColorKey[] = [
      "bg", "bg-secondary", "bg-muted", "bg-emphasis",
      "text", "text-muted", "border", "accent", "selection",
    ];
    for (const key of keys) {
      const value = activeColors[key] ?? defaults[key];
      root.style.setProperty(`--color-${key}`, value);
    }

    // Sync the Windows title bar to match bg-secondary (no-op on other OSes).
    const captionColor =
      activeColors["bg-secondary"] ?? defaults["bg-secondary"];
    const rgb = parseCssColorToRgb(captionColor);
    if (rgb) {
      invoke("set_title_bar_theme", {
        isDark: resolvedTheme === "dark",
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
      }).catch(() => {});
    }
  }, [resolvedTheme, customColorsLight, customColorsDark]);

  // Set a single custom color for a given mode
  const setCustomColor = useCallback(
    async (mode: "light" | "dark", key: ThemeColorKey, value: string) => {
      const setter = mode === "light" ? setCustomColorsLightState : setCustomColorsDarkState;
      const settingsKey = mode === "light" ? "customColorsLight" : "customColorsDark";
      setter((prev) => {
        const updated = { ...prev, [key]: value };
        // Persist in background
        getSettings()
          .then((settings) => updateSettings({ ...settings, [settingsKey]: updated }))
          .catch((err) => console.error("Failed to save custom color:", err));
        return updated;
      });
    },
    [],
  );

  // Reset a single custom color back to theme default
  const resetCustomColor = useCallback(
    async (mode: "light" | "dark", key: ThemeColorKey) => {
      const setter = mode === "light" ? setCustomColorsLightState : setCustomColorsDarkState;
      const settingsKey = mode === "light" ? "customColorsLight" : "customColorsDark";
      setter((prev) => {
        const updated = { ...prev };
        delete updated[key];
        getSettings()
          .then((settings) =>
            updateSettings({
              ...settings,
              [settingsKey]: Object.keys(updated).length > 0 ? updated : undefined,
            }),
          )
          .catch((err) => console.error("Failed to reset custom color:", err));
        return updated;
      });
    },
    [],
  );

  // Reset all custom colors for a given mode
  const resetAllCustomColors = useCallback(
    async (mode: "light" | "dark") => {
      const setter = mode === "light" ? setCustomColorsLightState : setCustomColorsDarkState;
      const settingsKey = mode === "light" ? "customColorsLight" : "customColorsDark";
      setter({});
      try {
        const settings = await getSettings();
        await updateSettings({ ...settings, [settingsKey]: undefined });
      } catch (err) {
        console.error("Failed to reset all custom colors:", err);
      }
    },
    [],
  );

  // Set a single custom keyboard shortcut (removes override if equal to default)
  const setCustomShortcut = useCallback(
    (actionId: ShortcutActionId, binding: string) => {
      setCustomShortcutsState((prev) => {
        const updated = { ...prev };
        if (binding === DEFAULT_SHORTCUTS[actionId]) {
          delete updated[actionId];
        } else {
          updated[actionId] = binding;
        }
        getSettings()
          .then((settings) =>
            updateSettings({
              ...settings,
              customShortcuts:
                Object.keys(updated).length > 0 ? updated : undefined,
            }),
          )
          .catch((err) =>
            console.error("Failed to persist custom shortcut:", err),
          );
        return updated;
      });
    },
    [],
  );

  const resetCustomShortcut = useCallback((actionId: ShortcutActionId) => {
    setCustomShortcutsState((prev) => {
      if (!(actionId in prev)) return prev;
      const updated = { ...prev };
      delete updated[actionId];
      getSettings()
        .then((settings) =>
          updateSettings({
            ...settings,
            customShortcuts:
              Object.keys(updated).length > 0 ? updated : undefined,
          }),
        )
        .catch((err) => console.error("Failed to reset custom shortcut:", err));
      return updated;
    });
  }, []);

  const resetAllShortcuts = useCallback(async () => {
    setCustomShortcutsState({});
    try {
      const settings = await getSettings();
      await updateSettings({ ...settings, customShortcuts: undefined });
    } catch (err) {
      console.error("Failed to reset all custom shortcuts:", err);
    }
  }, []);

  // Live CSS variable update during drag (no persistence)
  const setEditorMaxWidthLive = useCallback((value: string) => {
    document.documentElement.style.setProperty("--editor-max-width", value);
  }, []);

  /** Updates `--sidebar-width` CSS variable immediately during drag without writing to settings. */
  const setSidebarWidthLive = useCallback((px: number) => {
    document.documentElement.style.setProperty("--sidebar-width", `${px}px`);
  }, []);

  // Don't render until initialized to prevent flash
  if (!isInitialized) {
    return null;
  }

  return (
    <ThemeContext.Provider
      value={{
        theme,
        resolvedTheme,
        setTheme,
        cycleTheme,
        editorFontSettings,
        setEditorFontSetting,
        resetEditorFontSettings,
        reloadSettings,
        textDirection,
        setTextDirection,
        noteSortOrder,
        setNoteSortOrder,
        spellCheck,
        setSpellCheck,
        editorWidth,
        setEditorWidth,
        interfaceZoom,
        setInterfaceZoom,
        customEditorWidthPx,
        setCustomEditorWidthPx,
        setEditorMaxWidthLive,
        sidebarWidthPx,
        setSidebarWidthPx,
        setSidebarWidthLive,
        customColorsLight,
        customColorsDark,
        setCustomColor,
        resetCustomColor,
        resetAllCustomColors,
        customShortcuts,
        setCustomShortcut,
        resetCustomShortcut,
        resetAllShortcuts,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}
