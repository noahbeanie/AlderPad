import { useEffect, useRef, useState, type ReactNode } from "react";
import { MinusIcon, PlusIcon } from "../icons";
import { cn } from "../../lib/utils";

export function SettingsHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 pb-4 border-b border-border">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-[-0.02em] text-text">
          {title}
        </h1>
        {description && (
          <p className="text-sm text-text-muted mt-1">{description}</p>
        )}
      </div>
      {action && <div className="shrink-0 pt-0.5">{action}</div>}
    </div>
  );
}

export function SettingsSection({
  title,
  description,
  action,
  children,
  className,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-2.5", className)}>
      {(title || description || action) && (
        <div className="flex items-end justify-between gap-3 px-0.5">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                {title}
              </h2>
            )}
            {description && (
              <p className="text-xs text-text-muted mt-0.5">{description}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function SettingsCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-surface divide-y divide-border shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.18)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SettingsRow({
  title,
  description,
  children,
  align = "center",
  htmlFor,
  className,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  align?: "center" | "start";
  htmlFor?: string;
  className?: string;
}) {
  const LabelTag = htmlFor ? "label" : "div";
  return (
    <div
      className={cn(
        "px-4 py-3.5 flex justify-between gap-4",
        align === "start" ? "items-start" : "items-center",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <LabelTag
          {...(htmlFor ? { htmlFor } : {})}
          className={cn(
            "block text-sm font-medium text-text",
            htmlFor && "cursor-pointer",
          )}
        >
          {title}
        </LabelTag>
        {description && (
          <div className="text-xs text-text-muted mt-0.5 leading-relaxed">
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsBadge({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "accent";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center h-5 px-2 rounded-full text-[11px] font-medium leading-none tabular-nums shrink-0",
        tone === "accent"
          ? "bg-accent/14 text-accent border border-accent/25"
          : "bg-bg-muted text-text-muted border border-border",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function SettingsEmptyState({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "px-3.5 py-2.5 rounded-lg border border-dashed border-border bg-bg/50 text-xs text-text-muted",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SettingsSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  options: { value: T; label: string; className?: string }[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex h-8 p-0.5 rounded-lg border border-border bg-bg gap-0.5",
        className,
      )}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              "px-3 h-full rounded-md text-xs font-medium transition-all cursor-pointer",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
              active
                ? "bg-surface text-text shadow-2xs ring-1 ring-border"
                : "text-text-muted hover:text-text hover:bg-bg-muted/60",
              opt.className,
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function SettingsStepper({
  value,
  min,
  max,
  step = 1,
  integer = false,
  suffix,
  onChange,
  onDecrement,
  onIncrement,
  decrementLabel,
  incrementLabel,
  inputLabel,
  id,
  className,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  suffix?: string;
  onChange: (next: number) => void;
  onDecrement: () => void;
  onIncrement: () => void;
  decrementLabel: string;
  incrementLabel: string;
  inputLabel: string;
  id?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  const skipBlurRef = useRef(false);

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = integer ? parseInt(draft, 10) : parseFloat(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(Math.max(parsed, min), max);
    const normalized = integer
      ? Math.round(clamped)
      : Math.round(clamped * 100) / 100;
    setDraft(String(normalized));
    if (normalized !== value) {
      onChange(normalized);
    }
  };

  return (
    <div
      className={cn(
        "inline-flex items-center h-8 w-38 rounded-lg border border-border bg-bg overflow-hidden",
        "focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25 transition-colors",
        className,
      )}
    >
      <button
        type="button"
        onClick={onDecrement}
        disabled={value <= min}
        aria-label={decrementLabel}
        title={decrementLabel}
        className="w-8 h-full flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted border-r border-border transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0 focus:outline-none focus-visible:bg-bg-muted"
      >
        <MinusIcon className="w-3.5 h-3.5 stroke-[1.8]" />
      </button>
      <div className="relative flex-1 h-full min-w-0">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={step}
          value={draft}
          aria-label={inputLabel}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (skipBlurRef.current) {
              skipBlurRef.current = false;
              return;
            }
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              skipBlurRef.current = true;
              setDraft(String(value));
              e.currentTarget.blur();
            }
          }}
          className={cn(
            "w-full h-full bg-transparent text-sm text-text text-center tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
            suffix ? "pl-1.5 pr-6" : "px-1.5",
          )}
        />
        {suffix && (
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-text-muted">
            {suffix}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onIncrement}
        disabled={value >= max}
        aria-label={incrementLabel}
        title={incrementLabel}
        className="w-8 h-full flex items-center justify-center text-text-muted hover:text-text hover:bg-bg-muted border-l border-border transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0 focus:outline-none focus-visible:bg-bg-muted"
      >
        <PlusIcon className="w-3.5 h-3.5 stroke-[1.8]" />
      </button>
    </div>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5.5 w-9.5 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-1 focus-visible:ring-offset-bg",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        checked
          ? "bg-accent border-transparent"
          : "bg-bg-emphasis border-border",
      )}
    >
      <span
        className={cn(
          "inline-block h-4 w-4 rounded-full bg-[#fcfbf7] shadow-xs transition-transform duration-150",
          checked ? "translate-x-4.25" : "translate-x-0.5",
        )}
      />
    </button>
  );
}
