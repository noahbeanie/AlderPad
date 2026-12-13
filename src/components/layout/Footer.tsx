import { memo } from "react";
import { SettingsIcon } from "../icons";
import { useShortcuts } from "../../context/ThemeContext";

interface FooterProps {
  onOpenSettings?: () => void;
}

export const Footer = memo(function Footer({ onOpenSettings }: FooterProps) {
  const { getShortcutLabel } = useShortcuts();
  const settingsShortcut = getShortcutLabel("openSettings");

  return (
    <div className="shrink-0 border-t border-border/70 px-2 py-1.5">
      <button
        type="button"
        onClick={onOpenSettings}
        title={`Settings (${settingsShortcut})`}
        className="group/settings w-full h-8.5 px-2.5 rounded-lg flex items-center gap-2.5 text-[13.5px] text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
      >
        <SettingsIcon className="w-4 h-4 stroke-[1.6] shrink-0" />
        <span className="flex-1 text-left truncate">Settings</span>
        <span className="text-[11px] text-text-muted/60 opacity-0 group-hover/settings:opacity-100 transition-opacity shrink-0">
          {settingsShortcut}
        </span>
      </button>
    </div>
  );
});
