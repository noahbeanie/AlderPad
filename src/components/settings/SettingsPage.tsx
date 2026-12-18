import { useState, useEffect, useRef } from "react";
import { getVersion } from "@tauri-apps/api/app";
import {
  ArrowLeftIcon,
  FolderIcon,
  SettingsIcon,
  SwatchIcon,
  KeyboardIcon,
  InfoIcon,
  IntegrationsIcon,
} from "../icons";
import { GeneralSettingsSection } from "./GeneralSettingsSection";
import { StorageSettingsSection } from "./StorageSettingsSection";
import { AppearanceSettingsSection } from "./EditorSettingsSection";
import { ShortcutsSettingsSection } from "./ShortcutsSettingsSection";
import { AboutSettingsSection } from "./AboutSettingsSection";
import { ToolsSettingsSection } from "./ToolsSettingsSection";
import { isMac } from "../../lib/platform";
import { useShortcuts } from "../../context/ThemeContext";
import { useUpdates } from "../../context/UpdateContext";
import { cn } from "../../lib/utils";

export type SettingsTab =
  | "general"
  | "storage"
  | "tools"
  | "editor"
  | "shortcuts"
  | "about";

interface SettingsPageProps {
  onBack: () => void;
  initialTab?: SettingsTab;
  onOpenTemplates?: () => void;
}

const tabs: {
  id: SettingsTab;
  label: string;
  icon: typeof FolderIcon;
}[] = [
  { id: "general", label: "General", icon: SettingsIcon },
  { id: "storage", label: "Storage", icon: FolderIcon },
  { id: "editor", label: "Appearance", icon: SwatchIcon },
  { id: "shortcuts", label: "Shortcuts", icon: KeyboardIcon },
  ...(isMac
    ? [{ id: "tools" as const, label: "CLI Tool", icon: IntegrationsIcon }]
    : []),
  { id: "about", label: "About", icon: InfoIcon },
];

export function SettingsPage({
  onBack,
  initialTab,
  onOpenTemplates,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    initialTab ?? "general",
  );
  const [appVersion, setAppVersion] = useState<string>("");
  const { getShortcutLabel } = useShortcuts();
  const { hasAvailableUpdate } = useUpdates();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  // Reset scroll position when tab changes
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  // Esc closes Settings when not typing in an input, recording a shortcut, or inside a dialog/popover
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector("[data-shortcut-recording='true']")) return;
      if (document.querySelector("[data-color-picker-open='true']")) return;
      if (document.querySelector("[role='alertdialog'], [role='dialog']")) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      onBack();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onBack]);

  return (
    <div className="h-full flex bg-bg w-full">
      {/* Left navigation rail */}
      <aside className="w-56 h-full bg-bg-secondary border-r border-border flex flex-col select-none shrink-0">
        {/* macOS overlay traffic-light clearance */}
        {isMac && <div className="h-10 shrink-0" data-tauri-drag-region />}

        {/* Back to Notes button */}
        <div className={cn("px-2.5 pb-2", isMac ? "pt-0" : "pt-3.5")}>
          <button
            type="button"
            onClick={onBack}
            title={`Back to notes (Esc or ${getShortcutLabel("openSettings")})`}
            className="group/back w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm font-medium text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <ArrowLeftIcon className="w-4 h-4 stroke-[1.7] shrink-0" />
            <span className="flex-1 text-left">Back to Notes</span>
            <kbd className="text-[10px] font-sans text-text-muted/70 bg-bg-muted px-1.5 py-0.5 rounded opacity-0 group-hover/back:opacity-100 transition-opacity shrink-0">
              Esc
            </kbd>
          </button>
        </div>

        <div className="px-4 pt-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
          Settings
        </div>

        {/* Navigation tabs */}
        <nav
          aria-label="Settings"
          className="flex-1 px-2.5 pb-3 flex flex-col gap-0.5"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-all cursor-pointer text-left",
                  "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                  isActive
                    ? "bg-bg text-text font-medium shadow-2xs ring-1 ring-border"
                    : "text-text-muted hover:text-text hover:bg-bg-muted/70 font-normal",
                )}
              >
                <Icon
                  className={cn(
                    "w-4 h-4 stroke-[1.6] shrink-0 transition-colors",
                    isActive ? "text-accent" : "text-text-muted",
                  )}
                />
                <span className="flex-1">{tab.label}</span>
                {tab.id === "about" && hasAvailableUpdate && (
                  <span
                    className="w-2 h-2 rounded-full bg-accent shrink-0"
                    aria-label="Update available"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Quiet bottom brand stamp */}
        <div className="px-4 py-3 border-t border-border flex items-center justify-between gap-2 text-xs text-text-muted">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/alderpad-icon.png"
              alt=""
              className="w-4 h-4 object-contain opacity-90 shrink-0"
            />
            <span className="font-medium text-text-muted truncate">
              AlderPad
            </span>
          </div>
          {appVersion && (
            <span className="text-[11px] font-mono text-text-muted/80 tabular-nums shrink-0">
              v{appVersion}
            </span>
          )}
        </div>
      </aside>

      {/* Main settings content area */}
      <main className="flex-1 flex flex-col bg-bg overflow-hidden min-w-0">
        {isMac && <div className="h-10 shrink-0" data-tauri-drag-region />}

        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-auto scrollbar-gutter-stable"
        >
          <div
            className={cn(
              "w-full max-w-3xl mx-auto px-8 pb-14",
              isMac ? "pt-1" : "pt-6",
            )}
          >
            {activeTab === "general" && (
              <GeneralSettingsSection onOpenTemplates={onOpenTemplates} />
            )}
            {activeTab === "storage" && <StorageSettingsSection />}
            {activeTab === "tools" && isMac && <ToolsSettingsSection />}
            {activeTab === "editor" && <AppearanceSettingsSection />}
            {activeTab === "shortcuts" && <ShortcutsSettingsSection />}
            {activeTab === "about" && <AboutSettingsSection />}
          </div>
        </div>
      </main>
    </div>
  );
}
