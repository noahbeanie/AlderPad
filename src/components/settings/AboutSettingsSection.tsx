import { useState, useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { Button } from "../ui";
import { ExternalLinkIcon, GithubIcon } from "../icons";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
} from "./SettingsPrimitives";

export function AboutSettingsSection() {
  const [appVersion, setAppVersion] = useState<string>("");

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
  }, []);

  const handleOpenUrl = async (url: string) => {
    try {
      await invoke("open_url_safe", { url });
    } catch (err) {
      console.error("Failed to open URL:", err);
      toast.error(err instanceof Error ? err.message : "Failed to open URL");
    }
  };

  return (
    <div className="space-y-7">
      <SettingsHeader title="About" />

      <SettingsCard>
        <div className="p-5 flex items-start gap-4">
          <div className="w-15 h-15 rounded-2xl bg-bg border border-border/80 flex items-center justify-center shrink-0 shadow-xs">
            <img
              src="/alderpad-icon.png"
              alt="AlderPad"
              className="w-11 h-11 object-contain drop-shadow-xs select-none"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-semibold tracking-[-0.015em] text-text">
                AlderPad
              </h2>
              <span className="text-xs font-mono text-text-muted bg-bg border border-border/75 px-2 py-0.25 rounded-full">
                v{appVersion || "…"}
              </span>
            </div>
            <p className="text-sm text-text-muted mt-1.5 leading-relaxed">
              A fast, native desktop notebook built in Rust. Every note is
              stored as a plain <code className="font-mono text-xs">.md</code>{" "}
              file in your chosen folder, readable and portable with any text
              editor.
            </p>
            <div className="flex items-center gap-2 mt-4">
              <Button
                onClick={() =>
                  handleOpenUrl("https://github.com/noahbeanie/alderpad")
                }
                variant="outline"
                size="sm"
                className="gap-1.5 bg-bg"
              >
                <GithubIcon className="w-4 h-4 stroke-[1.6]" />
                GitHub
              </Button>
              <Button
                onClick={() =>
                  handleOpenUrl(
                    "https://github.com/noahbeanie/alderpad/issues",
                  )
                }
                variant="ghost"
                size="sm"
                className="gap-1.5 text-text-muted hover:text-text"
              >
                Report an Issue
                <ExternalLinkIcon className="w-3.5 h-3.5 stroke-[1.6]" />
              </Button>
            </div>
          </div>
        </div>
      </SettingsCard>

      <SettingsSection title="Details">
        <SettingsCard>
          <div className="px-4 py-3 flex items-center justify-between text-sm">
            <span className="text-text-muted">Note Format</span>
            <span className="font-medium text-text">
              Plain Markdown (<code className="font-mono text-xs">.md</code>)
            </span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between text-sm">
            <span className="text-text-muted">Storage</span>
            <span className="font-medium text-text">
              Local or network folder
            </span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between text-sm">
            <span className="text-text-muted">License</span>
            <span className="font-medium text-text">MIT</span>
          </div>
        </SettingsCard>
      </SettingsSection>
    </div>
  );
}
