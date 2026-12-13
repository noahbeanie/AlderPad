import { useEffect, useState } from "react";
import { useTheme, defaultThemeColors } from "../../context/ThemeContext";
import { Button, CodeCopyButton, IconButton, Input, Select } from "../ui";
import { ColorPicker } from "../ui/ColorPicker";
import type {
  FontFamily,
  TextDirection,
  EditorWidth,
  ThemeColorKey,
} from "../../types/note";
import {
  CheckIcon,
  ChevronRightIcon,
  EyeIcon,
  MinusIcon,
  PlusIcon,
} from "../icons";
import { cn } from "../../lib/utils";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
  SettingsRow,
} from "./SettingsPrimitives";

const colorLabels: { key: ThemeColorKey; label: string; group: string }[] = [
  { key: "bg", label: "Background", group: "Surfaces" },
  { key: "bg-secondary", label: "Sidebar", group: "Surfaces" },
  { key: "bg-muted", label: "Hover & Subtle Fill", group: "Surfaces" },
  { key: "bg-emphasis", label: "Strong Fill", group: "Surfaces" },
  { key: "text", label: "Text", group: "Text & UI" },
  { key: "text-muted", label: "Secondary Text", group: "Text & UI" },
  { key: "accent", label: "Accent & Buttons", group: "Text & UI" },
  { key: "border", label: "Borders", group: "Text & UI" },
  { key: "selection", label: "Selection Highlight", group: "Text & UI" },
];

const textDirectionOptions: { value: TextDirection; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "ltr", label: "LTR" },
  { value: "rtl", label: "RTL" },
];

const editorWidthOptions: { value: EditorWidth; label: string }[] = [
  { value: "narrow", label: "Narrow" },
  { value: "normal", label: "Normal" },
  { value: "wide", label: "Wide" },
  { value: "full", label: "Full" },
  { value: "custom", label: "Custom" },
];

const fontFamilyOptions: { value: FontFamily; label: string }[] = [
  { value: "system-sans", label: "Sans" },
  { value: "serif", label: "Serif" },
  { value: "monospace", label: "Mono" },
];

const boldWeightOptions = [
  { value: 500, label: "Medium", excludeForMonospace: true },
  { value: 600, label: "Semibold", excludeForMonospace: false },
  { value: 700, label: "Bold", excludeForMonospace: false },
  { value: 800, label: "Extra Bold", excludeForMonospace: false },
];

function BufferedNumberInput({
  value,
  min,
  max,
  step,
  integer = false,
  onCommit,
  className,
}: {
  value: number;
  min: number;
  max: number;
  step?: string;
  integer?: boolean;
  onCommit: (next: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = integer ? parseInt(draft, 10) : parseFloat(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(Math.max(parsed, min), max);
    const normalized = integer
      ? Math.round(clamped)
      : Math.round(clamped * 100) / 100;
    setDraft(String(normalized));
    if (normalized !== value) {
      onCommit(normalized);
    }
  };

  return (
    <Input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          setDraft(String(value));
          e.currentTarget.blur();
        }
      }}
      className={cn(
        "w-full h-8.5 bg-bg text-center tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
        className,
      )}
    />
  );
}

function ThemeModePreview({ mode }: { mode: "light" | "dark" | "system" }) {
  const renderHalf = (tone: "light" | "dark") => {
    const isDark = tone === "dark";
    const bg = isDark ? "#151412" : "#faf8f4";
    const sidebar = isDark ? "#1d1b18" : "#f2eee6";
    const border = isDark ? "#2e2b26" : "#e3ddd1";
    const lineStrong = isDark ? "#e6e1d8" : "#26231e";
    const lineMuted = isDark ? "#6b655c" : "#b5ae9f";
    const accent = isDark ? "#7da886" : "#3d6347";
    return (
      <div
        className="flex h-full w-full overflow-hidden"
        style={{ backgroundColor: bg }}
      >
        <div
          className="w-[30%] h-full p-1.5 flex flex-col gap-1 border-r"
          style={{ backgroundColor: sidebar, borderColor: border }}
        >
          <div
            className="h-1.5 w-5 rounded-full"
            style={{ backgroundColor: accent }}
          />
          <div
            className="h-1 w-full rounded-full opacity-55"
            style={{ backgroundColor: lineMuted }}
          />
          <div
            className="h-1 w-4/5 rounded-full opacity-40"
            style={{ backgroundColor: lineMuted }}
          />
          <div
            className="h-1 w-3/4 rounded-full opacity-40"
            style={{ backgroundColor: lineMuted }}
          />
        </div>
        <div className="flex-1 p-2 flex flex-col gap-1.5">
          <div
            className="h-2 w-3/5 rounded-full opacity-85"
            style={{ backgroundColor: lineStrong }}
          />
          <div
            className="h-1 w-full rounded-full opacity-45"
            style={{ backgroundColor: lineMuted }}
          />
          <div
            className="h-1 w-5/6 rounded-full opacity-45"
            style={{ backgroundColor: lineMuted }}
          />
          <div
            className="mt-0.5 h-3.5 w-full rounded-sm border"
            style={{
              backgroundColor: isDark
                ? "rgba(125,168,134,0.10)"
                : "rgba(61,99,71,0.07)",
              borderColor: border,
            }}
          />
        </div>
      </div>
    );
  };

  if (mode === "system") {
    return (
      <div className="relative h-16 w-full rounded-lg overflow-hidden border border-border/80 flex">
        <div className="w-1/2 h-full overflow-hidden border-r border-border/70">
          {renderHalf("light")}
        </div>
        <div className="w-1/2 h-full overflow-hidden">{renderHalf("dark")}</div>
      </div>
    );
  }

  return (
    <div className="relative h-16 w-full rounded-lg overflow-hidden border border-border/80">
      {renderHalf(mode)}
    </div>
  );
}

export function AppearanceSettingsSection() {
  const {
    theme,
    resolvedTheme,
    setTheme,
    editorFontSettings,
    setEditorFontSetting,
    resetEditorFontSettings,
    textDirection,
    setTextDirection,
    editorWidth,
    setEditorWidth,
    interfaceZoom,
    setInterfaceZoom,
    customEditorWidthPx,
    setCustomEditorWidthPx,
    customColorsLight,
    customColorsDark,
    setCustomColor,
    resetCustomColor,
    resetAllCustomColors,
  } = useTheme();

  const hasCustomFonts =
    editorFontSettings.baseFontFamily !== "system-sans" ||
    editorFontSettings.baseFontSize !== 15 ||
    editorFontSettings.boldWeight !== 600 ||
    editorFontSettings.lineHeight !== 1.6 ||
    textDirection !== "auto" ||
    editorWidth !== "normal" ||
    Math.round(interfaceZoom * 100) !== 100;

  const isMonospace = editorFontSettings.baseFontFamily === "monospace";
  const availableWeightOptions = boldWeightOptions.filter(
    (opt) => !isMonospace || !opt.excludeForMonospace,
  );

  const handleFontFamilyChange = (newFamily: FontFamily) => {
    setEditorFontSetting("baseFontFamily", newFamily);
    if (newFamily === "monospace" && editorFontSettings.boldWeight === 500) {
      setEditorFontSetting("boldWeight", 600);
    }
  };

  const currentFontLabel =
    fontFamilyOptions.find((f) => f.value === editorFontSettings.baseFontFamily)
      ?.label ?? "Sans";

  return (
    <div className="space-y-7">
      <SettingsHeader
        title="Appearance"
        description="Theme, colors, typography, and reading layout."
      />

      {/* Theme */}
      <SettingsSection title="Theme">
        <SettingsCard className="divide-y divide-border/60">
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-3 gap-3">
              {(
                [
                  { id: "light", label: "Light" },
                  { id: "dark", label: "Dark" },
                  { id: "system", label: "System" },
                ] as const
              ).map(({ id, label }) => {
                const active = theme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTheme(id)}
                    className={cn(
                      "group flex flex-col gap-2 p-2 rounded-xl border text-left transition-all cursor-pointer",
                      active
                        ? "border-accent bg-accent/8 ring-1 ring-accent/40"
                        : "border-border/80 bg-bg hover:border-text-muted/50",
                    )}
                  >
                    <ThemeModePreview mode={id} />
                    <div className="flex items-center justify-between px-0.5">
                      <span
                        className={cn(
                          "text-xs font-medium",
                          active ? "text-text" : "text-text-muted group-hover:text-text",
                        )}
                      >
                        {label}
                      </span>
                      {active && (
                        <span className="w-4 h-4 rounded-full bg-accent text-text-inverse flex items-center justify-center">
                          <CheckIcon className="w-2.5 h-2.5 stroke-[2.5]" />
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {theme === "system" && (
              <p className="text-xs text-text-muted px-0.5">
                Following your OS theme ({resolvedTheme}).
              </p>
            )}
          </div>

          {/* Color overrides */}
          <div className="px-4 py-3 space-y-2">
            {theme === "system" ? (
              <>
                <ColorsExpandable
                  label="Customize light colors"
                  mode="light"
                  customColors={customColorsLight}
                  setCustomColor={setCustomColor}
                  resetCustomColor={resetCustomColor}
                  resetAllCustomColors={resetAllCustomColors}
                />
                <ColorsExpandable
                  label="Customize dark colors"
                  mode="dark"
                  customColors={customColorsDark}
                  setCustomColor={setCustomColor}
                  resetCustomColor={resetCustomColor}
                  resetAllCustomColors={resetAllCustomColors}
                />
              </>
            ) : (
              <ColorsExpandable
                label="Customize colors"
                mode={resolvedTheme}
                customColors={
                  resolvedTheme === "dark" ? customColorsDark : customColorsLight
                }
                setCustomColor={setCustomColor}
                resetCustomColor={resetCustomColor}
                resetAllCustomColors={resetAllCustomColors}
              />
            )}
          </div>
        </SettingsCard>
      </SettingsSection>

      {/* Typography & Layout */}
      <SettingsSection
        title="Typography & Layout"
        action={
          hasCustomFonts ? (
            <button
              type="button"
              onClick={resetEditorFontSettings}
              className="text-xs text-text-muted hover:text-text font-medium cursor-pointer transition-colors"
            >
              Reset to defaults
            </button>
          ) : undefined
        }
      >
        <SettingsCard>
          <SettingsRow title="Font Family">
            <div className="inline-flex p-0.5 rounded-lg border border-border/80 bg-bg">
              {fontFamilyOptions.map((opt) => {
                const active = editorFontSettings.baseFontFamily === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleFontFamilyChange(opt.value)}
                    className={cn(
                      "px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer",
                      active
                        ? "bg-bg-muted text-text shadow-2xs"
                        : "text-text-muted hover:text-text",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </SettingsRow>

          <SettingsRow title="Font Size">
            <div className="flex items-center gap-1.5 w-38">
              <IconButton
                variant="outline"
                size="md"
                className="bg-bg shrink-0"
                onClick={() =>
                  setEditorFontSetting(
                    "baseFontSize",
                    Math.max(12, editorFontSettings.baseFontSize - 1),
                  )
                }
                disabled={editorFontSettings.baseFontSize <= 12}
                title="Decrease font size"
              >
                <MinusIcon className="w-3.5 h-3.5" />
              </IconButton>
              <div className="relative flex-1">
                <BufferedNumberInput
                  value={editorFontSettings.baseFontSize}
                  min={12}
                  max={24}
                  integer
                  onCommit={(next) =>
                    setEditorFontSetting("baseFontSize", next)
                  }
                  className="pr-5"
                />
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-text-muted">
                  px
                </span>
              </div>
              <IconButton
                variant="outline"
                size="md"
                className="bg-bg shrink-0"
                onClick={() =>
                  setEditorFontSetting(
                    "baseFontSize",
                    Math.min(24, editorFontSettings.baseFontSize + 1),
                  )
                }
                disabled={editorFontSettings.baseFontSize >= 24}
                title="Increase font size"
              >
                <PlusIcon className="w-3.5 h-3.5" />
              </IconButton>
            </div>
          </SettingsRow>

          <SettingsRow title="Bold Weight">
            <Select
              value={editorFontSettings.boldWeight}
              onChange={(e) =>
                setEditorFontSetting("boldWeight", Number(e.target.value))
              }
              className="w-38 h-8.5 bg-bg"
            >
              {availableWeightOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </SettingsRow>

          <SettingsRow title="Line Height">
            <div className="flex items-center gap-1.5 w-38">
              <IconButton
                variant="outline"
                size="md"
                className="bg-bg shrink-0"
                onClick={() =>
                  setEditorFontSetting(
                    "lineHeight",
                    Math.max(
                      1.0,
                      Math.round((editorFontSettings.lineHeight - 0.1) * 10) /
                        10,
                    ),
                  )
                }
                disabled={editorFontSettings.lineHeight <= 1.0}
                title="Tighter line height"
              >
                <MinusIcon className="w-3.5 h-3.5" />
              </IconButton>
              <BufferedNumberInput
                value={editorFontSettings.lineHeight}
                min={1.0}
                max={2.5}
                step="0.1"
                onCommit={(next) => setEditorFontSetting("lineHeight", next)}
              />
              <IconButton
                variant="outline"
                size="md"
                className="bg-bg shrink-0"
                onClick={() =>
                  setEditorFontSetting(
                    "lineHeight",
                    Math.min(
                      2.5,
                      Math.round((editorFontSettings.lineHeight + 0.1) * 10) /
                        10,
                    ),
                  )
                }
                disabled={editorFontSettings.lineHeight >= 2.5}
                title="Looser line height"
              >
                <PlusIcon className="w-3.5 h-3.5" />
              </IconButton>
            </div>
          </SettingsRow>

          <SettingsRow title="Page Width">
            <Select
              value={editorWidth}
              onChange={(e) => setEditorWidth(e.target.value as EditorWidth)}
              className="w-38 h-8.5 bg-bg"
            >
              {editorWidthOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </SettingsRow>

          {editorWidth === "custom" && (
            <SettingsRow title="Custom Width">
              <div className="relative w-38">
                <BufferedNumberInput
                  value={customEditorWidthPx}
                  min={480}
                  max={3840}
                  step="10"
                  integer
                  onCommit={setCustomEditorWidthPx}
                  className="pr-7"
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-text-muted">
                  px
                </span>
              </div>
            </SettingsRow>
          )}

          <SettingsRow title="Text Direction">
            <Select
              value={textDirection}
              onChange={(e) =>
                setTextDirection(e.target.value as TextDirection)
              }
              className="w-38 h-8.5 bg-bg"
            >
              {textDirectionOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </SettingsRow>

          <SettingsRow title="Interface Zoom">
            <div className="flex items-center gap-1.5 w-38">
              <IconButton
                variant="outline"
                size="md"
                className="bg-bg shrink-0"
                onClick={() => setInterfaceZoom((prev) => prev - 0.05)}
                disabled={interfaceZoom <= 0.7}
                title="Zoom out"
              >
                <MinusIcon className="w-3.5 h-3.5" />
              </IconButton>
              <span className="text-sm font-medium tabular-nums flex-1 text-center">
                {Math.round(interfaceZoom * 100)}%
              </span>
              <IconButton
                variant="outline"
                size="md"
                className="bg-bg shrink-0"
                onClick={() => setInterfaceZoom((prev) => prev + 0.05)}
                disabled={interfaceZoom >= 1.5}
                title="Zoom in"
              >
                <PlusIcon className="w-3.5 h-3.5" />
              </IconButton>
            </div>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      {/* Live Preview */}
      <SettingsSection title="Live Preview">
        <div className="rounded-xl border border-border/85 bg-bg overflow-hidden relative">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-border/60 bg-bg-secondary/45">
            <div className="flex items-center gap-1.5 text-xs font-medium text-text-muted">
              <EyeIcon className="w-3.5 h-3.5 stroke-[1.6]" />
              <span>Editor Preview</span>
            </div>
            <span className="text-[11px] font-mono text-text-muted">
              {currentFontLabel} · {editorFontSettings.baseFontSize}px ·{" "}
              {editorFontSettings.lineHeight}×
            </span>
          </div>

          <div className="p-6 max-h-112 overflow-hidden">
            <div
              className="prose prose-lg dark:prose-invert max-w-xl mx-auto"
              dir={textDirection}
              style={{
                fontFamily:
                  editorFontSettings.baseFontFamily === "system-sans"
                    ? "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
                    : editorFontSettings.baseFontFamily === "serif"
                      ? "ui-serif, Georgia, Cambria, 'Times New Roman', Times, serif"
                      : "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, 'DejaVu Sans Mono', monospace",
                fontSize: `${editorFontSettings.baseFontSize}px`,
              }}
            >
              <h1>Quarterly Planning Notes</h1>
              <p>
                A lightweight outline for keeping projects, meeting takeaways,
                and daily tasks organized in plain Markdown.{" "}
                <strong>Clear structure</strong> keeps writing effortless.
              </p>

              <h2>Key Priorities</h2>
              <ul>
                <li>
                  <strong>Finalize launch checklist</strong> — Review open items
                  before Friday
                </li>
                <li>
                  <strong>Refine typography</strong> — Tune line height and page
                  width for long reading sessions
                </li>
                <li>
                  <strong>Archive completed work</strong> — Move finished notes
                  into dedicated folders
                </li>
              </ul>

              <div className="relative my-1">
                <div className="absolute top-2 right-2 z-10">
                  <CodeCopyButton
                    text={`function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return \`\${year}-\${month}-\${day}\`;
}`}
                  />
                </div>
                <pre className="pt-10">
                  <code>
                    {`function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return \`\${year}-\${month}-\${day}\`;
}`}
                  </code>
                </pre>
              </div>
            </div>
          </div>

          <div className="absolute bottom-0 left-0 right-0 h-28 bg-linear-to-t from-bg to-transparent pointer-events-none" />
        </div>
      </SettingsSection>
    </div>
  );
}

function ColorsExpandable({
  label,
  mode,
  customColors,
  setCustomColor,
  resetCustomColor,
  resetAllCustomColors,
}: {
  label: string;
  mode: "light" | "dark";
  customColors: Partial<Record<ThemeColorKey, string>>;
  setCustomColor: (
    mode: "light" | "dark",
    key: ThemeColorKey,
    value: string,
  ) => void;
  resetCustomColor: (mode: "light" | "dark", key: ThemeColorKey) => void;
  resetAllCustomColors: (mode: "light" | "dark") => void;
}) {
  const defaults = defaultThemeColors[mode];
  const customCount = Object.keys(customColors).length;

  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-text-muted hover:text-text select-none flex items-center gap-1.5 py-0.5 font-medium text-xs">
        <ChevronRightIcon className="w-3.5 h-3.5 stroke-2 transition-transform [[open]>&]:rotate-90" />
        <span>{label}</span>
        {customCount > 0 && (
          <span className="text-[11px] px-1.5 py-0.25 rounded-full bg-accent/12 text-accent font-medium">
            {customCount}
          </span>
        )}
        {customCount > 0 && (
          <Button
            onClick={(e) => {
              e.preventDefault();
              resetAllCustomColors(mode);
            }}
            variant="ghost"
            size="xs"
            className="ml-auto text-xs"
          >
            Reset all
          </Button>
        )}
      </summary>

      <div className="mt-2.5 rounded-lg border border-border/80 bg-bg divide-y divide-border/50">
        {(() => {
          let lastGroup = "";
          return colorLabels.map(({ key, label: colorLabel, group }) => {
            const showGroup = group !== lastGroup;
            lastGroup = group;
            const currentVal = customColors[key] ?? defaults[key];
            return (
              <div key={key}>
                {showGroup && (
                  <div className="px-3.5 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted/80 bg-bg-secondary/40">
                    {group}
                  </div>
                )}
                <div className="flex items-center justify-between px-3.5 py-2">
                  <span className="text-xs font-medium text-text">
                    {colorLabel}
                  </span>
                  <div className="flex items-center gap-2.5">
                    <span className="text-[11px] font-mono text-text-muted uppercase">
                      {currentVal}
                    </span>
                    <ColorPicker
                      color={currentVal}
                      defaultColor={defaults[key]}
                      onChange={(value) => setCustomColor(mode, key, value)}
                      onReset={() => resetCustomColor(mode, key)}
                    />
                  </div>
                </div>
              </div>
            );
          });
        })()}
      </div>
    </details>
  );
}
