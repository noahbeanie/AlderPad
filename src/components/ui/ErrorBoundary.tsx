import { Component, type ReactNode, type ErrorInfo } from "react";
import { Button } from "./Button";

interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: "app" | "editor";
  resetKey?: string | number | null;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.scope ?? "app"}]`, error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    // Automatically recover when switching to a different note
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, error: null });
    }
  }

  handleRecover = () => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isEditor = this.props.scope === "editor";

    return (
      <div
        className={
          isEditor
            ? "flex-1 flex items-center justify-center bg-bg p-8"
            : "h-screen w-screen flex items-center justify-center bg-bg p-8"
        }
      >
        <div className="max-w-md w-full rounded-xl border border-border bg-bg-secondary/60 p-6 space-y-4 shadow-sm">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-text">
              {isEditor
                ? "Something went wrong rendering this note"
                : "AlderPad ran into an unexpected error"}
            </h2>
            <p className="text-sm text-text-muted leading-relaxed">
              {isEditor
                ? "Your note file on disk is safe. You can reload the editor, switch to another note in the sidebar, or inspect the error below."
                : "Your notes on disk are safe. Reload the window to get back to work."}
            </p>
          </div>

          {this.state.error?.message && (
            <details className="text-xs text-text-muted">
              <summary className="cursor-pointer select-none hover:text-text">
                Error details
              </summary>
              <pre className="mt-2 p-2.5 rounded-md bg-bg border border-border overflow-x-auto font-mono text-[11px] whitespace-pre-wrap break-words">
                {this.state.error.message}
              </pre>
            </details>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button variant="primary" size="sm" onClick={this.handleRecover}>
              {isEditor ? "Reload Editor" : "Try Again"}
            </Button>
            {!isEditor && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.location.reload()}
              >
                Reload Window
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
