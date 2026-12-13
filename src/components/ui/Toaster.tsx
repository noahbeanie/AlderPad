import { useTheme } from "../../context/ThemeContext";
import { Toaster as Sonner } from "sonner";

export function Toaster() {
  const { resolvedTheme } = useTheme();

  return (
    <Sonner
      theme={resolvedTheme}
      position="bottom-right"
      offset={20}
      toastOptions={{
        classNames: {
          toast:
            "group toast !bg-bg !border-border !text-text shadow-lg rounded-lg w-full max-w-76",
          description: "!text-text-muted",
          actionButton: "!bg-accent !text-text-inverse",
          cancelButton: "!bg-bg-muted !text-text",
          error:
            "!bg-bg !text-text !border-red-500/45 [&_[data-icon]]:!text-red-500",
          success:
            "!bg-bg !text-text !border-accent/50 [&_[data-icon]]:!text-accent",
          warning:
            "!bg-bg !text-text !border-amber-500/50 [&_[data-icon]]:!text-amber-500",
          info: "!bg-bg !text-text !border-border [&_[data-icon]]:!text-text-muted",
        },
      }}
    />
  );
}
