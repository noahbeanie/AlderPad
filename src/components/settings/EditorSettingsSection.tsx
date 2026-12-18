import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTheme, defaultThemeColors } from "../../context/ThemeContext";
import { Button, Input, Select } from "../ui";
import { ColorPicker, formatColorDisplay } from "../ui/ColorPicker";
import type {
  FontFamily,
  TextDirection,
  EditorWidth,
  ThemeColorKey,
} from "../../types/note";
import { CheckIcon, ChevronRightIcon, EyeIcon, MinusIcon, PlusIcon } from "../icons";
import { cn } from "../../lib/utils";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SettingsBadge,
  SettingsSegmentedControl,
  SettingsStepper,
  ToggleSwitch,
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
  { value: "narrow", label: "Narrow (576px)" },
  { value: "normal", label: "Normal (768px)" },
  { value: "wide", label: "Wide (1024px)" },
  { value: "full", label: "Full width" },
  { value: "custom", label: "Custom" },
];

const fontFamilyOptions: {
  value: FontFamily;
  label: string;
  className: string;
}[] = [
  { value: "system-sans", label: "Sans", className: "font-sans" },
  { value: "serif", label: "Serif", className: "font-serif" },
  { value: "monospace", label: "Mono", className: "font-mono" },
];

const boldWeightOptions = [
  { value: 500, label: "Medium", excludeForMonospace: true },
  { value: 600, label: "Semibold", excludeForMonospace: false },
  { value: 700, label: "Bold", excludeForMonospace: false },
  { value: 800, label: "Extra Bold", excludeForMonospace: false },
];

function CustomWidthInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const skipBlurRef = useRef(false);
  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const parsed = parseInt(draft, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(Math.max(Math.round(parsed), 480), 3840);
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <div className="relative w-38">
      <Input
        id="custom-width-input"
        type="number"
        min={480}
        max={3840}
        step={10}
        value={draft}
        aria-label="Custom page width in pixels"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (skipBlurRef.current) {
            skipBlurRef.current = false;
            return;
          }
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            skipBlurRef.current = true;
            setDraft(String(value));
            e.currentTarget.blur();
          }
        }}
        className="h-8 pr-7 text-center tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      />
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-text-muted">
        px
      </span>
    </div>
  );
}

function ThemeModePreview({ mode }: { mode: "light" | "dark" | "system" }) {
  const renderWindow = (tone: "light" | "dark") => {
    const isDark = tone === "dark";
    // Match exact Warm Alder tokens in App.css (sidebar is darker than canvas in both modes)
    const bg = isDark ? "#181714" : "#fcfbf7";
    const sidebar = isDark ? "#12110f" : "#f4f1ea";
    const border = isDark ? "rgba(244,241,234,0.12)" : "rgba(45,42,36,0.12)";
    const lineStrong = isDark ? "#f3efe6" : "#22201c";
    const lineMuted = isDark ? "#a69f92" : "#686257";
    const accent = isDark ? "#7da886" : "#3d6347";
    const activeRow = isDark ? "rgba(244,241,234,0.08)" : "rgba(45,42,36,0.07)";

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
            className="h-1.5 w-4 rounded-full mb-0.5"
            style={{ backgroundColor: accent }}
          />
          <div
            className="h-2 w-full rounded-[3px] px-1 flex items-center"
            style={{ backgroundColor: activeRow }}
          >
            <div
              className="h-1 w-3/4 rounded-full opacity-75"
              style={{ backgroundColor: lineStrong }}
            />
          </div>
          <div
            className="h-1 w-4/5 rounded-full opacity-40 ml-1"
            style={{ backgroundColor: lineMuted }}
          />
          <div
            className="h-1 w-2/3 rounded-full opacity-30 ml-1"
            style={{ backgroundColor: lineMuted }}
          />
        </div>
        <div className="flex-1 p-2.5 flex flex-col gap-1.5">
          <div
            className="h-2 w-3/5 rounded-full opacity-85"
            style={{ backgroundColor: lineStrong }}
          />
          <div
            className="h-1 w-full rounded-full opacity-40"
            style={{ backgroundColor: lineMuted }}
          />
          <div
            className="h-1 w-5/6 rounded-full opacity-35"
            style={{ backgroundColor: lineMuted }}
          />
          <div
            className="mt-1 h-4 w-full rounded border"
            style={{
              backgroundColor: isDark
                ? "rgba(125,168,134,0.1)"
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
      <div className="relative h-18 w-full rounded-lg overflow-hidden border border-border">
        <div className="absolute inset-0">{renderWindow("dark")}</div>
        <div
          className="absolute inset-0"
          style={{ clipPath: "inset(0 50% 0 0)" }}
        >
          {renderWindow("light")}
        </div>
        <div
          className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2"
          style={{ backgroundColor: "rgba(128,124,116,0.35)" }}
        />
      </div>
    );
  }

  return (
    <div className="relative h-18 w-full rounded-lg overflow-hidden border border-border">
      {renderWindow(mode)}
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
    spellCheck,
    setSpellCheck,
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

  const zoomPercent = Math.round(interfaceZoom * 100);
  const hasCustomFonts =
    editorFontSettings.baseFontFamily !== "system-sans" ||
    editorFontSettings.baseFontSize !== 15 ||
    editorFontSettings.boldWeight !== 600 ||
    editorFontSettings.lineHeight !== 1.6 ||
    textDirection !== "auto" ||
    editorWidth !== "normal" ||
    zoomPercent !== 100;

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

  const currentWidthLabel =
    editorWidth === "custom"
      ? `${customEditorWidthPx}px`
      : editorWidth === "full"
        ? "Full"
        : editorWidth === "narrow"
          ? "576px"
          : editorWidth === "wide"
            ? "1024px"
            : "768px";

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="Appearance"
        description="Theme, colors, typography, and reading layout."
      />

      {/* Theme */}
      <SettingsSection title="Theme">
        <SettingsCard>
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
                    aria-pressed={active}
                    onClick={() => setTheme(id)}
                    className={cn(
                      "group flex flex-col gap-2 p-2 rounded-xl border text-left transition-all cursor-pointer",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-1 focus-visible:ring-offset-bg",
                      active
                        ? "border-accent bg-accent/8 ring-1 ring-accent/35"
                        : "border-border bg-bg hover:border-text-muted/45",
                    )}
                  >
                    <ThemeModePreview mode={id} />
                    <div className="flex items-center justify-between px-0.5">
                      <span
                        className={cn(
                          "text-xs font-medium",
                          active
                            ? "text-text"
                            : "text-text-muted group-hover:text-text",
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
                  resolvedTheme === "dark"
                    ? customColorsDark
                    : customColorsLight
                }
                setCustomColor={setCustomColor}
                resetCustomColor={resetCustomColor}
                resetAllCustomColors={resetAllCustomColors}
              />
            )}
          </div>
        </SettingsCard>
      </SettingsSection>

      {/* Typography & Layout (with compact live preview directly above) */}
      <SettingsSection
        title="Typography & Layout"
        action={
          hasCustomFonts ? (
            <button
              type="button"
              onClick={() => {
                resetEditorFontSettings();
                toast.success("Typography and layout reset to defaults");
              }}
              className="text-xs text-text-muted hover:text-text font-medium cursor-pointer transition-colors rounded px-1 py-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              Reset to defaults
            </button>
          ) : undefined
        }
      >
        <SettingsCard className="overflow-hidden">
          {/* Compact live preview using actual .prose CSS tokens */}
          <div className="bg-bg">
            <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-border bg-bg-secondary/50">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-text-muted">
                <EyeIcon className="w-3.5 h-3.5 stroke-[1.6]" />
                <span>Live Preview</span>
              </div>
              <span className="text-[11px] font-mono text-text-muted tabular-nums">
                {currentFontLabel} · {editorFontSettings.baseFontSize}px ·{" "}
                {editorFontSettings.lineHeight}× · {currentWidthLabel}
              </span>
            </div>
            <div className="px-6 py-4 max-h-48 overflow-hidden">
              <div
                className="prose prose-lg dark:prose-invert max-w-none"
                dir={textDirection}
              >
                <h2 className="!mt-0 !mb-1.5">Quarterly Planning Notes</h2>
                <p className="!mb-2">
                  Keep projects, meeting takeaways, and daily tasks organized in
                  one place. <strong>Clear structure</strong> keeps writing fast
                  and effortless.
                </p>
                <ul className="!my-0">
                  <li>
                    <strong>Finalize launch checklist</strong> — Review open
                    items before Friday
                  </li>
                  <li>
                    <strong>Refine layout</strong> — Tune size, spacing, and
                    page width to fit your screen
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <SettingsRow title="Font Family">
            <SettingsSegmentedControl
              options={fontFamilyOptions}
              value={editorFontSettings.baseFontFamily}
              onChange={handleFontFamilyChange}
              ariaLabel="Font family"
            />
          </SettingsRow>

          <SettingsRow title="Font Size" htmlFor="font-size-input">
            <SettingsStepper
              id="font-size-input"
              value={editorFontSettings.baseFontSize}
              min={12}
              max={24}
              integer
              suffix="px"
              onChange={(next) => setEditorFontSetting("baseFontSize", next)}
              onDecrement={() =>
                setEditorFontSetting(
                  "baseFontSize",
                  Math.max(12, editorFontSettings.baseFontSize - 1),
                )
              }
              onIncrement={() =>
                setEditorFontSetting(
                  "baseFontSize",
                  Math.min(24, editorFontSettings.baseFontSize + 1),
                )
              }
              decrementLabel="Decrease font size"
              incrementLabel="Increase font size"
              inputLabel="Font size in pixels"
            />
          </SettingsRow>

          <SettingsRow title="Bold Weight" htmlFor="bold-weight-select">
            <Select
              id="bold-weight-select"
              value={editorFontSettings.boldWeight}
              onChange={(e) =>
                setEditorFontSetting("boldWeight", Number(e.target.value))
              }
              className="w-38"
            >
              {availableWeightOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </SettingsRow>

          <SettingsRow title="Line Height" htmlFor="line-height-input">
            <SettingsStepper
              id="line-height-input"
              value={editorFontSettings.lineHeight}
              min={1.0}
              max={2.5}
              step={0.1}
              onChange={(next) => setEditorFontSetting("lineHeight", next)}
              onDecrement={() =>
                setEditorFontSetting(
                  "lineHeight",
                  Math.max(
                    1.0,
                    Math.round((editorFontSettings.lineHeight - 0.1) * 10) / 10,
                  ),
                )
              }
              onIncrement={() =>
                setEditorFontSetting(
                  "lineHeight",
                  Math.min(
                    2.5,
                    Math.round((editorFontSettings.lineHeight + 0.1) * 10) / 10,
                  ),
                )
              }
              decrementLabel="Tighter line height"
              incrementLabel="Looser line height"
              inputLabel="Line height"
            />
          </SettingsRow>

          <SettingsRow title="Page Width" htmlFor="page-width-select">
            <Select
              id="page-width-select"
              value={editorWidth}
              onChange={(e) => setEditorWidth(e.target.value as EditorWidth)}
              className="w-38"
            >
              {editorWidthOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </SettingsRow>

          {editorWidth === "custom" && (
            <SettingsRow title="Custom Width" htmlFor="custom-width-input">
              <CustomWidthInput
                value={customEditorWidthPx}
                onCommit={setCustomEditorWidthPx}
              />
            </SettingsRow>
          )}

          <SettingsRow title="Text Direction">
            <SettingsSegmentedControl
              options={textDirectionOptions}
              value={textDirection}
              onChange={setTextDirection}
              ariaLabel="Text direction"
            />
          </SettingsRow>

          <SettingsRow
            title="Spellcheck"
            description="Underline misspelled words while writing."
            htmlFor="spellcheck-toggle"
          >
            <ToggleSwitch
              id="spellcheck-toggle"
              checked={spellCheck}
              onChange={setSpellCheck}
              ariaLabel="Toggle spellcheck"
            />
          </SettingsRow>

          <SettingsRow
            title="Interface Zoom"
            description="Scales the entire window. Click the percentage to reset."
          >
            <div className="inline-flex items-center h-8 w-38 rounded-lg border border-border bg-bg overflow-hidden">
              <button
                type="button"
                onClick={() => setInterfaceZoom((prev) => prev - 0.05)}
                disabled={interfaceZoom <= 0.7}
                aria-label="Zoom out"
                title="Zoom out"
                className="w-8 h-full flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted border-r border-border transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0 focus:outline-none focus-visible:bg-bg-muted"
              >
                <MinusIcon className="w-3.5 h-3.5 stroke-[1.8]" />
              </button>
              <button
                type="button"
                onClick={() => setInterfaceZoom(1)}
                disabled={zoomPercent === 100}
                title={zoomPercent === 100 ? "Default zoom" : "Reset to 100%"}
                className="flex-1 h-full text-sm font-medium text-text tabular-nums text-center hover:bg-bg-muted/70 transition-colors cursor-pointer disabled:cursor-default disabled:hover:bg-transparent focus:outline-none focus-visible:bg-bg-muted"
              >
                {zoomPercent}%
              </button>
              <button
                type="button"
                onClick={() => setInterfaceZoom((prev) => prev + 0.05)}
                disabled={interfaceZoom >= 1.5}
                aria-label="Zoom in"
                title="Zoom in"
                className="w-8 h-full flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted border-l border-border transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0 focus:outline-none focus-visible:bg-bg-muted"
              >
                <PlusIcon className="w-3.5 h-3.5 stroke-[1.8]" />
              </button>
            </div>
          </SettingsRow>
        </SettingsCard>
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
  const [open, setOpen] = useState(false);
  const defaults = defaultThemeColors[mode];
  const customCount = Object.keys(customColors).length;

  return (
    <div className="text-sm">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="cursor-pointer text-text-muted hover:text-text select-none inline-flex items-center gap-1.5 py-0.5 font-medium text-xs rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <ChevronRightIcon
            className={cn(
              "w-3.5 h-3.5 stroke-2 transition-transform",
              open && "rotate-90",
            )}
          />
          <span>{label}</span>
          {customCount > 0 && (
            <SettingsBadge tone="accent">{customCount}</SettingsBadge>
          )}
        </button>

        {customCount > 0 && (
          <Button
            onClick={() => {
              resetAllCustomColors(mode);
              toast.success(
                `Reset ${mode} theme colors to defaults`,
              );
            }}
            variant="ghost"
            size="xs"
            className="text-xs"
          >
            Reset all
          </Button>
        )}
      </div>

      {open && (
        <div className="mt-2.5 rounded-lg border border-border bg-bg divide-y divide-border">
          {(() => {
            let lastGroup = "";
            return colorLabels.map(({ key, label: colorLabel, group }) => {
              const showGroup = group !== lastGroup;
              lastGroup = group;
              const currentVal = customColors[key] ?? defaults[key];
              return (
                <div key={key}>
                  {showGroup && (
                    <div className="px-3.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted bg-bg-secondary/60">
                      {group}
                    </div>
                  )}
                  <div className="flex items-center justify-between px-3.5 py-2">
                    <span className="text-xs font-medium text-text">
                      {colorLabel}
                    </span>
                    <div className="flex items-center gap-2.5">
                      <span className="text-[11px] font-mono text-text-muted tabular-nums">
                        {formatColorDisplay(currentVal)}
                      </span>
                      <ColorPicker
                        color={currentVal}
                        defaultColor={defaults[key]}
                        ariaLabel={`Pick ${colorLabel.toLowerCase()} color`}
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
      )}
    </div>
  );
}
