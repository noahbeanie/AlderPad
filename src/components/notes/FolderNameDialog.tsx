import { useState, useEffect, useCallback, useRef } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui";
import { Input } from "../ui";

interface FolderNameDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (name: string) => void | Promise<void>;
  title?: string;
  description?: string;
  confirmLabel?: string;
  defaultValue?: string;
  placeholder?: string;
  itemLabel?: string;
}

function validateFolderName(raw: string, label: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) {
    return `${label} cannot contain ".." or be "."`;
  }
  if (/[/\\]/.test(trimmed)) {
    return `${label} cannot contain "/" or "\\"`;
  }
  if (/[<>:"|?*\x00-\x1f]/.test(trimmed)) {
    return `${label} contains invalid characters`;
  }
  if (trimmed.startsWith(".")) {
    return `${label} cannot start with a dot`;
  }
  return null;
}

export function FolderNameDialog({
  open,
  onOpenChange,
  onConfirm,
  title = "Create New Folder",
  description = "Enter a name for your new folder",
  confirmLabel = "Create",
  defaultValue = "",
  placeholder = "Folder name",
  itemLabel = "Folder name",
}: FolderNameDialogProps) {
  const [name, setName] = useState(defaultValue);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(defaultValue);
    setIsSubmitting(false);
    submittingRef.current = false;
    // Auto-focus with delay to ensure dialog is rendered
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      if (defaultValue) {
        inputRef.current?.select();
      }
    }, 50);
    return () => window.clearTimeout(timer);
  }, [open, defaultValue]);

  const validationError = validateFolderName(name, itemLabel);
  const canConfirm = Boolean(name.trim()) && !validationError && !isSubmitting;

  const handleConfirm = useCallback(async () => {
    const trimmed = name.trim();
    if (!trimmed || validateFolderName(trimmed, itemLabel) || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await onConfirm(trimmed);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [name, itemLabel, onConfirm]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Enter") {
        e.preventDefault();
        void handleConfirm();
      }
    },
    [handleConfirm],
  );

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="-mt-1">
            {description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div>
          <Input
            ref={inputRef}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className="mt-1"
            aria-invalid={Boolean(validationError)}
          />
          {validationError && (
            <p className="text-xs text-danger mt-1.5">{validationError}</p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              void handleConfirm();
            }}
            disabled={!canConfirm}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
