import { useCallback, useEffect, useReducer } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { Button } from "../ui";
import { CopyIcon, RefreshCwIcon, SpinnerIcon } from "../icons";
import * as cliService from "../../services/cli";
import type { CliStatus } from "../../services/cli";
import { getErrorMessage } from "../../lib/utils";
import {
  SettingsHeader,
  SettingsSection,
  SettingsCard,
} from "./SettingsPrimitives";

type CliState = {
  status: CliStatus | null;
  loaded: boolean;
  error: boolean;
  operating: boolean;
};

type CliAction =
  | { type: "loading" }
  | { type: "loaded"; status: CliStatus }
  | { type: "error" }
  | { type: "operating" }
  | { type: "operated"; status: CliStatus }
  | { type: "operate_failed" };

const cliInitialState: CliState = {
  status: null,
  loaded: false,
  error: false,
  operating: false,
};

function cliReducer(state: CliState, action: CliAction): CliState {
  switch (action.type) {
    case "loading":
      return { ...state, loaded: false, error: false };
    case "loaded":
      return { ...state, status: action.status, loaded: true, error: false };
    case "error":
      return { ...state, error: true };
    case "operating":
      return { ...state, operating: true };
    case "operated":
      return { ...state, status: action.status, operating: false };
    case "operate_failed":
      return { ...state, operating: false };
  }
}

function CliUsageBlock() {
  return (
    <div className="rounded-lg border border-border bg-bg px-3.5 py-2.5 text-xs space-y-1.5">
      <div className="flex items-center justify-between gap-4">
        <code className="font-mono text-text">alderpad file.md</code>
        <span className="text-text-muted">Open a note</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <code className="font-mono text-text">alderpad .</code>
        <span className="text-text-muted">Open a folder</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <code className="font-mono text-text">alderpad</code>
        <span className="text-text-muted">Launch AlderPad</span>
      </div>
    </div>
  );
}

export function ToolsSettingsSection() {
  const [cli, dispatchCli] = useReducer(cliReducer, cliInitialState);

  const loadStatus = useCallback(() => {
    dispatchCli({ type: "loading" });
    cliService
      .getCliStatus()
      .then((status) => dispatchCli({ type: "loaded", status }))
      .catch((err) => {
        console.error("Failed to get CLI status:", err);
        dispatchCli({ type: "error" });
      });
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleInstallCli = async () => {
    dispatchCli({ type: "operating" });
    try {
      await cliService.installCli();
      const status = await cliService.getCliStatus();
      dispatchCli({ type: "operated", status });
      toast.success(
        "CLI tool installed. Open a new terminal to run alderpad.",
      );
    } catch (err) {
      dispatchCli({ type: "operate_failed" });
      toast.error(getErrorMessage(err, "Failed to install CLI tool"));
    }
  };

  const handleUninstallCli = async () => {
    dispatchCli({ type: "operating" });
    try {
      await cliService.uninstallCli();
      const status = await cliService.getCliStatus();
      dispatchCli({ type: "operated", status });
      toast.success("CLI tool uninstalled.");
    } catch (err) {
      dispatchCli({ type: "operate_failed" });
      toast.error(getErrorMessage(err, "Failed to uninstall CLI tool"));
    }
  };

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="CLI Tool"
        description="Launch AlderPad or open files and folders directly from your terminal."
      />

      <SettingsSection title="Command">
        {cli.error ? (
          <SettingsCard>
            <div className="px-4 py-3.5 flex items-center justify-between gap-4">
              <p className="text-sm text-danger">
                Could not check CLI status. Try again or restart AlderPad.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={loadStatus}
                className="gap-1.5 shrink-0"
              >
                <RefreshCwIcon className="w-3.5 h-3.5 stroke-[1.7]" />
                Retry
              </Button>
            </div>
          </SettingsCard>
        ) : cli.status === null ? (
          <SettingsCard>
            <div className="p-6 flex items-center justify-center">
              <SpinnerIcon className="w-4.5 h-4.5 stroke-[1.5] animate-spin text-text-muted" />
            </div>
          </SettingsCard>
        ) : (
          <SettingsCard>
            <div className="px-4 py-3.5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <span
                  className={
                    cli.status.installed
                      ? "w-2 h-2 rounded-full bg-accent"
                      : "w-2 h-2 rounded-full bg-text-muted/40"
                  }
                />
                <div>
                  <div className="text-sm font-medium text-text">
                    {cli.status.installed ? "Installed" : "Not installed"}
                  </div>
                  <div className="text-xs text-text-muted">
                    {cli.status.installed ? (
                      <>
                        Available on your PATH as{" "}
                        <code className="font-mono text-text">alderpad</code>
                      </>
                    ) : (
                      <>
                        Install the{" "}
                        <code className="font-mono text-text">alderpad</code>{" "}
                        command to your PATH
                      </>
                    )}
                  </div>
                </div>
              </div>

              {cli.status.installed ? (
                <Button
                  onClick={handleUninstallCli}
                  disabled={cli.operating}
                  variant="outline"
                  size="sm"
                >
                  {cli.operating ? (
                    <>
                      <SpinnerIcon className="w-3.25 h-3.25 mr-1.5 animate-spin" />
                      Removing…
                    </>
                  ) : (
                    "Uninstall"
                  )}
                </Button>
              ) : (
                <Button
                  onClick={handleInstallCli}
                  disabled={cli.operating}
                  variant="primary"
                  size="sm"
                >
                  {cli.operating ? (
                    <>
                      <SpinnerIcon className="w-3.25 h-3.25 mr-1.5 animate-spin" />
                      Installing…
                    </>
                  ) : (
                    "Install CLI"
                  )}
                </Button>
              )}
            </div>

            {cli.status.installed && cli.status.path && (
              <div className="px-4 py-3 flex items-center justify-between gap-4">
                <span className="text-xs font-medium text-text-muted">
                  Location
                </span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 text-xs font-mono text-text bg-bg border border-border/75 px-2.5 py-1 rounded-md max-w-72 truncate cursor-pointer hover:bg-bg-muted transition-colors"
                  title="Click to copy path"
                  onClick={async () => {
                    try {
                      await invoke("copy_to_clipboard", {
                        text: cli.status!.path!,
                      });
                      toast.success("Path copied to clipboard");
                    } catch {
                      toast.error("Failed to copy path");
                    }
                  }}
                >
                  <span className="truncate">{cli.status.path}</span>
                  <CopyIcon className="w-3 h-3 stroke-[1.7] text-text-muted shrink-0" />
                </button>
              </div>
            )}

            <div className="px-4 py-3.5 space-y-2">
              <div className="text-xs font-medium text-text-muted">Usage</div>
              <CliUsageBlock />
            </div>
          </SettingsCard>
        )}
      </SettingsSection>
    </div>
  );
}
