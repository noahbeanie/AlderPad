import { useState, useEffect, useMemo } from "react";
import { toast } from "sonner";
import {
  buildShortcutCategories,
  DEFAULT_SHORTCUTS,
  findShortcutConflict,
  formatShortcutLabel,
  getShortcutDefinition,
  recordShortcutFromEvent,
  type ShortcutActionId,
} from "../../lib/shortcuts";
import { useShortcuts } from "../../context/ThemeContext";
import { Button, Input } from "../ui";
import { RefreshCwIcon, SearchIcon, XIcon } from "../icons";
import { isMac } from "../../lib/platform";
import { cn } from "../../lib/utils";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
  SettingsBadge,
} from "./SettingsPrimitives";

function KeyboardKey({
  keyLabel,
  accent,
}: {
  keyLabel: string;
  accent?: boolean;
}) {
  return (
    <kbd
      className={cn(
        "text-xs px-1.75 py-0.5 rounded-md min-w-6.5 inline-flex items-center justify-center font-sans border shadow-[0_1px_0_var(--color-border)]",
        accent
          ? "bg-accent/12 text-accent border-accent/30 font-medium"
          : "bg-bg text-text border-border",
      )}
    >
      {keyLabel}
    </kbd>
  );
}

const settingsCategories = ["Navigation", "Notes", "Editor"];

export function ShortcutsSettingsSection() {
  const {
    customShortcuts,
    setCustomShortcut,
    resetCustomShortcut,
    resetAllShortcuts,
  } = useShortcuts();
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [filter, setFilter] = useState("");

  const categories = useMemo(
    () => buildShortcutCategories(customShortcuts),
    [customShortcuts],
  );

  const customizedCount = (
    Object.keys(customShortcuts) as ShortcutActionId[]
  ).filter(
    (id) =>
      Boolean(customShortcuts[id]) &&
      customShortcuts[id] !== DEFAULT_SHORTCUTS[id],
  ).length;
  const query = filter.trim().toLowerCase();

  useEffect(() => {
    if (!recordingId) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (e.key === "Escape") {
        setRecordingId(null);
        return;
      }

      if (
        e.key === "Control" ||
        e.key === "Meta" ||
        e.key === "Alt" ||
        e.key === "AltGraph" ||
        e.key === "Shift" ||
        e.key === "OS" ||
        e.key === "CapsLock" ||
        e.key === "NumLock" ||
        e.key === "ScrollLock" ||
        e.key === "Dead" ||
        e.key === "Process" ||
        e.key === "ContextMenu" ||
        e.key === "Fn"
      ) {
        return;
      }

      const recorded = recordShortcutFromEvent(e);
      if (!recorded) {
        toast.info(
          isMac
            ? "Include ⌘, ⌃, or ⌥ (or press F1–F12)"
            : "Include Ctrl or Alt (or press F1–F12)",
          {
            id: "shortcut-recorder-hint",
            duration: 2000,
          },
        );
        return;
      }

      const conflictId = findShortcutConflict(
        recordingId,
        recorded,
        customShortcuts,
      );
      if (conflictId) {
        const conflictDef = getShortcutDefinition(conflictId);
        toast.error(
          `${formatShortcutLabel(recorded)} is already used by "${conflictDef?.description ?? conflictId}"`,
        );
        return;
      }

      const def = getShortcutDefinition(recordingId);
      setCustomShortcut(recordingId, recorded);
      setRecordingId(null);
      toast.success(
        `${def?.description ?? "Shortcut"} set to ${formatShortcutLabel(recorded)}`,
      );
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-shortcut-recording='true']")) {
        setRecordingId(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("mousedown", handleMouseDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("mousedown", handleMouseDown, {
        capture: true,
      });
    };
  }, [recordingId, customShortcuts, setCustomShortcut]);

  const visibleCategories = useMemo(() => {
    return settingsCategories
      .map((name) => {
        const category = categories.find((c) => c.title === name);
        if (!category) return null;
        const filtered = query
          ? category.shortcuts.filter(
              (item) =>
                item.description.toLowerCase().includes(query) ||
                item.keys.join(" ").toLowerCase().includes(query),
            )
          : category.shortcuts;
        if (filtered.length === 0) return null;
        return { title: name, shortcuts: filtered };
      })
      .filter((c): c is { title: string; shortcuts: typeof categories[number]["shortcuts"] } => c !== null);
  }, [categories, query]);

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="Shortcuts"
        description="Click a customizable shortcut to rebind it. Press Esc to cancel."
        action={
          customizedCount > 0 ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setRecordingId(null);
                resetAllShortcuts();
                toast.success("All shortcuts reset to defaults");
              }}
              className="gap-1.5"
            >
              <RefreshCwIcon className="w-3.5 h-3.5 stroke-[1.7]" />
              Reset all ({customizedCount})
            </Button>
          ) : undefined
        }
      />

      {/* Quick filter */}
      <div className="relative">
        <SearchIcon className="w-4 h-4 stroke-[1.7] text-text-muted pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
        <Input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              if (filter) {
                setFilter("");
              } else {
                e.currentTarget.blur();
              }
            }
          }}
          placeholder="Filter shortcuts…"
          aria-label="Filter shortcuts"
          className="h-9 bg-surface focus:bg-bg pl-9 pr-8"
        />
        {filter && (
          <button
            type="button"
            onClick={() => setFilter("")}
            aria-label="Clear filter"
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-text-muted hover:text-text hover:bg-bg-muted cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <XIcon className="w-3.5 h-3.5 stroke-[1.8]" />
          </button>
        )}
      </div>

      {visibleCategories.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface px-4 py-8 text-center text-sm text-text-muted">
          No shortcuts matching &ldquo;{filter.trim()}&rdquo;
        </div>
      ) : (
        <div className="space-y-6">
          {visibleCategories.map((category) => (
            <SettingsSection key={category.title} title={category.title}>
              <SettingsCard>
                {category.shortcuts.map((item) => {
                  const actionId = item.id;
                  const isRecording = !!actionId && recordingId === actionId;
                  const isCustomized =
                    !!actionId &&
                    !!customShortcuts[actionId] &&
                    customShortcuts[actionId] !== DEFAULT_SHORTCUTS[actionId];

                  return (
                    <div
                      key={`${item.description}-${actionId ?? item.keys.join("+")}`}
                      className={cn(
                        "flex items-center justify-between gap-4 px-4 py-2.5 transition-colors first:rounded-t-xl last:rounded-b-xl",
                        actionId && "hover:bg-bg-muted/40",
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm text-text truncate">
                          {item.description}
                        </span>
                        {isCustomized && (
                          <SettingsBadge tone="accent">Custom</SettingsBadge>
                        )}
                      </div>

                      {actionId ? (
                        <div className="flex items-center gap-2 shrink-0">
                          {isCustomized && !isRecording && (
                            <button
                              type="button"
                              onClick={() => {
                                resetCustomShortcut(actionId);
                                toast.success(
                                  `${item.description} reset to ${formatShortcutLabel(DEFAULT_SHORTCUTS[actionId])}`,
                                );
                              }}
                              title={`Reset to ${formatShortcutLabel(DEFAULT_SHORTCUTS[actionId])}`}
                              className="text-xs text-text-muted hover:text-text px-1.5 py-0.5 rounded hover:bg-bg-muted transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                            >
                              Reset
                            </button>
                          )}
                          <button
                            type="button"
                            data-shortcut-recording={
                              isRecording ? "true" : undefined
                            }
                            onClick={() =>
                              setRecordingId(isRecording ? null : actionId)
                            }
                            title={
                              isRecording
                                ? "Press a key combination, or Esc to cancel"
                                : "Click to change shortcut"
                            }
                            className={cn(
                              "flex items-center gap-1 px-2 py-1 -mr-2 rounded-lg border transition-colors cursor-pointer",
                              "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                              isRecording
                                ? "border-accent bg-accent/10 text-accent"
                                : "border-transparent hover:border-border hover:bg-bg",
                            )}
                          >
                            {isRecording ? (
                              <span className="text-xs font-medium px-1">
                                Press keys…
                              </span>
                            ) : (
                              item.keys.map((key, kIdx) => (
                                <KeyboardKey
                                  key={`${key}-${kIdx}`}
                                  keyLabel={key}
                                  accent={isCustomized}
                                />
                              ))
                            )}
                          </button>
                        </div>
                      ) : (
                        <div
                          className="flex items-center gap-2 shrink-0"
                          title="Built-in shortcut (not customizable)"
                        >
                          <span className="text-[11px] text-text-muted/75">
                            Built-in
                          </span>
                          <div className="flex items-center gap-1 opacity-75">
                            {item.keys.map((key, kIdx) => (
                              <KeyboardKey
                                key={`${key}-${kIdx}`}
                                keyLabel={key}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </SettingsCard>
            </SettingsSection>
          ))}
        </div>
      )}
    </div>
  );
}
