import { memo } from "react";
import { SettingsIcon } from "../icons";
import { useShortcuts } from "../../context/ThemeContext";
import { useUpdates } from "../../context/UpdateContext";

interface FooterProps {
  onOpenSettings?: () => void;
}

export const Footer = memo(function Footer({ onOpenSettings }: FooterProps) {
  const { getShortcutLabel } = useShortcuts();
  const { hasAvailableUpdate, updateInfo } = useUpdates();
  const settingsShortcut = getShortcutLabel("openSettings");

  return (
    <div className="shrink-0 border-t border-border/70 px-2 py-1.5">
      <button
        type="button"
        onClick={onOpenSettings}
        title={
          hasAvailableUpdate && updateInfo
            ? `Settings — AlderPad v${updateInfo.version} available (${settingsShortcut})`
            : `Settings (${settingsShortcut})`
        }
        className="group/settings w-full h-8.5 px-2.5 rounded-lg flex items-center gap-2.5 text-[13.5px] text-text-muted hover:text-text hover:bg-bg-muted transition-colors cursor-pointer"
      >
        <span className="relative shrink-0">
          <SettingsIcon className="w-4 h-4 stroke-[1.6]" />
          {hasAvailableUpdate && (
            <span
              className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-accent ring-2 ring-bg-secondary"
              aria-hidden="true"
            />
          )}
        </span>
        <span className="flex-1 text-left truncate">Settings</span>
        {hasAvailableUpdate ? (
          <span className="text-[10.5px] font-medium text-accent bg-accent/12 px-1.5 py-0.25 rounded-full shrink-0">
            Update
          </span>
        ) : (
          <span className="text-[11px] text-text-muted/60 opacity-0 group-hover/settings:opacity-100 transition-opacity shrink-0">
            {settingsShortcut}
          </span>
        )}
      </button>
    </div>
  );
});
