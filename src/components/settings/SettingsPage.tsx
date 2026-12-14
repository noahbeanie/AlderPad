import { useState, useEffect, useRef } from "react";
import {
  ArrowLeftIcon,
  FolderIcon,
  SwatchIcon,
  KeyboardIcon,
  InfoIcon,
  IntegrationsIcon,
} from "../icons";
import { GeneralSettingsSection } from "./GeneralSettingsSection";
import { AppearanceSettingsSection } from "./EditorSettingsSection";
import { ShortcutsSettingsSection } from "./ShortcutsSettingsSection";
import { AboutSettingsSection } from "./AboutSettingsSection";
import { ToolsSettingsSection } from "./ToolsSettingsSection";
import { isMac } from "../../lib/platform";
import { useShortcuts } from "../../context/ThemeContext";
import { useUpdates } from "../../context/UpdateContext";
import { cn } from "../../lib/utils";

export type SettingsTab = "general" | "tools" | "editor" | "shortcuts" | "about";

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
  { id: "general", label: "Folder", icon: FolderIcon },
  ...(isMac
    ? [{ id: "tools" as const, label: "CLI Tool", icon: IntegrationsIcon }]
    : []),
  { id: "editor", label: "Appearance", icon: SwatchIcon },
  { id: "shortcuts", label: "Shortcuts", icon: KeyboardIcon },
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
  const { getShortcutLabel } = useShortcuts();
  const { hasAvailableUpdate } = useUpdates();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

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

  // Esc closes Settings when not typing in an input, recording a shortcut, or inside an AlertDialog
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector("[data-shortcut-recording='true']")) return;
      if (document.querySelector("[role='alertdialog']")) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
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
        <div className={cn("px-2.5 pb-2", isMac ? "pt-0" : "pt-3")}>
          <button
            type="button"
            onClick={onBack}
            title={`Back to notes (${getShortcutLabel("openSettings")})`}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm font-medium text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
          >
            <ArrowLeftIcon className="w-4 h-4 stroke-[1.7] shrink-0" />
            <span>Back to Notes</span>
          </button>
        </div>

        <div className="px-4 pt-2 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted/75">
          Settings
        </div>

        {/* Navigation tabs */}
        <nav className="flex-1 px-2.5 pb-3 flex flex-col gap-0.5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-colors cursor-pointer text-left",
                  isActive
                    ? "bg-bg-muted text-text font-medium shadow-[inset_0_0_0_1px_var(--border)]"
                    : "text-text-muted hover:text-text hover:bg-bg-muted/60 font-normal",
                )}
              >
                <Icon
                  className={cn(
                    "w-4 h-4 stroke-[1.6] shrink-0",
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
        <div className="px-4 py-3 border-t border-border/60 flex items-center gap-2 text-xs text-text-muted/80">
          <img
            src="/alderpad-icon.png"
            alt=""
            className="w-4 h-4 object-contain opacity-90"
          />
          <span className="font-medium text-text-muted">AlderPad</span>
        </div>
      </aside>

      {/* Main settings content area */}
      <main className="flex-1 flex flex-col bg-bg overflow-hidden">
        {isMac && <div className="h-8 shrink-0" data-tauri-drag-region />}

        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-auto scrollbar-gutter-stable"
        >
          <div
            className={cn(
              "w-full max-w-2xl mx-auto px-8 pb-12",
              isMac ? "pt-2" : "pt-8",
            )}
          >
            {activeTab === "general" && (
              <GeneralSettingsSection onOpenTemplates={onOpenTemplates} />
            )}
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
