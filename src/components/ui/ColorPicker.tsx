import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { RgbaColorPicker } from "react-colorful";
import { cn } from "../../lib/utils";

interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

// Parse any CSS color string into {r, g, b, a}
function parseColor(cssColor: string): RgbaColor {
  // rgba(r, g, b, a)
  const rgbaMatch = cssColor.match(
    /^rgba\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\)$/,
  );
  if (rgbaMatch) {
    return {
      r: Math.round(Number(rgbaMatch[1])),
      g: Math.round(Number(rgbaMatch[2])),
      b: Math.round(Number(rgbaMatch[3])),
      a: Number(rgbaMatch[4]),
    };
  }
  // rgb(r, g, b)
  const rgbMatch = cssColor.match(
    /^rgb\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\)$/,
  );
  if (rgbMatch) {
    return {
      r: Math.round(Number(rgbMatch[1])),
      g: Math.round(Number(rgbMatch[2])),
      b: Math.round(Number(rgbMatch[3])),
      a: 1,
    };
  }
  // hex (#RGB, #RRGGBB, #RRGGBBAA)
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(cssColor)) {
    let hex = cssColor.slice(1);
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
    };
  }
  // Fallback: use canvas
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return { r: 0, g: 0, b: 0, a: 1 };
  ctx.fillStyle = cssColor;
  const normalized = ctx.fillStyle;
  if (normalized.startsWith("#")) return parseColor(normalized);
  const match = normalized.match(/[\d.]+/g);
  if (match && match.length >= 3) {
    const rawAlpha = match.length >= 4 ? parseFloat(match[3]) : 1;
    return {
      r: Number(match[0]),
      g: Number(match[1]),
      b: Number(match[2]),
      a: Number.isFinite(rawAlpha) ? Math.min(Math.max(rawAlpha, 0), 1) : 1,
    };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

// Convert {r, g, b, a} to a CSS string
function rgbaToString({ r, g, b, a }: RgbaColor): string {
  if (a >= 1) {
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 100) / 100})`;
}

// Extract hex portion (without #) from rgba
function rgbaToHex({ r, g, b }: RgbaColor): string {
  return ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

// Compare two parsed colors for equality
function colorsEqual(a: RgbaColor, b: RgbaColor): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b && Math.abs(a.a - b.a) < 0.005;
}

interface ColorPickerProps {
  color: string;
  defaultColor: string;
  onChange: (color: string) => void;
  onReset: () => void;
  ariaLabel?: string;
}

export function formatColorDisplay(cssColor: string): string {
  const { r, g, b, a } = parseColor(cssColor);
  const hex = `#${rgbaToHex({ r, g, b, a: 1 }).toUpperCase()}`;
  if (a >= 0.995) return hex;
  return `${hex} · ${Math.round(a * 100)}%`;
}

export function ColorPicker({
  color,
  defaultColor,
  onChange,
  onReset,
  ariaLabel = "Pick color",
}: ColorPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [hexDraft, setHexDraft] = useState("");
  const [opacityDraft, setOpacityDraft] = useState("100");
  const popoverRef = useRef<HTMLDivElement>(null);
  const swatchRef = useRef<HTMLButtonElement>(null);

  const parsed = useMemo(() => parseColor(color), [color]);
  const parsedDefault = useMemo(() => parseColor(defaultColor), [defaultColor]);
  const isCustom = !colorsEqual(parsed, parsedDefault);

  // Sync hex and opacity drafts when color changes externally or popover toggles
  useEffect(() => {
    setHexDraft(rgbaToHex(parsed).toUpperCase());
  }, [parsed.r, parsed.g, parsed.b, isOpen]);

  useEffect(() => {
    setOpacityDraft(String(Math.round(parsed.a * 100)));
  }, [parsed.a, isOpen]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node) &&
        swatchRef.current &&
        !swatchRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setIsOpen(false);
        swatchRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen]);

  const handleToggle = useCallback(() => {
    setIsOpen((prev) => {
      if (!prev && swatchRef.current) {
        const rect = swatchRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        setOpenUpward(spaceBelow < 310 && rect.top > spaceBelow);
      }
      return !prev;
    });
  }, []);

  const handlePickerChange = useCallback(
    (rgba: RgbaColor) => {
      onChange(rgbaToString(rgba));
    },
    [onChange],
  );

  const handleHexInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value.replace(/[^0-9a-fA-F]/g, "").slice(0, 6);
      setHexDraft(raw.toUpperCase());
      if (raw.length === 6) {
        const r = parseInt(raw.slice(0, 2), 16);
        const g = parseInt(raw.slice(2, 4), 16);
        const b = parseInt(raw.slice(4, 6), 16);
        onChange(rgbaToString({ r, g, b, a: parsed.a }));
      }
    },
    [onChange, parsed.a],
  );

  const handleHexBlur = useCallback(() => {
    setHexDraft(rgbaToHex(parsed).toUpperCase());
  }, [parsed]);

  const handleOpacityInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value.replace(/[^0-9]/g, "").slice(0, 3);
      setOpacityDraft(raw);
      if (raw === "") return;
      const val = parseInt(raw, 10);
      if (!Number.isFinite(val)) return;
      const clamped = Math.min(Math.max(val, 0), 100);
      onChange(rgbaToString({ ...parsed, a: clamped / 100 }));
    },
    [onChange, parsed],
  );

  const handleOpacityBlur = useCallback(() => {
    setOpacityDraft(String(Math.round(parsed.a * 100)));
  }, [parsed.a]);

  return (
    <div className="relative">
      <button
        type="button"
        ref={swatchRef}
        onClick={handleToggle}
        className={cn(
          "relative w-6.5 h-6.5 rounded-md border overflow-hidden transition-colors cursor-pointer",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-1 focus-visible:ring-offset-bg",
          isOpen ? "border-accent" : "border-border hover:border-text-muted",
        )}
        style={{
          backgroundImage:
            "linear-gradient(45deg, rgba(128,128,128,0.22) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.22) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.22) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.22) 75%)",
          backgroundSize: "8px 8px",
          backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0px",
        }}
        aria-label={ariaLabel}
        aria-expanded={isOpen}
      >
        <span
          className="absolute inset-0"
          style={{ backgroundColor: color }}
          aria-hidden="true"
        />
      </button>
      {isOpen && (
        <div
          ref={popoverRef}
          data-color-picker-open="true"
          className={cn(
            "absolute right-0 z-50 bg-bg border border-border rounded-xl shadow-xl p-3 flex flex-col gap-3 animate-in fade-in-0 zoom-in-95",
            openUpward ? "bottom-9 slide-in-from-bottom-2" : "top-9 slide-in-from-top-2",
          )}
        >
          <RgbaColorPicker color={parsed} onChange={handlePickerChange} />
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <span className="absolute left-2 top-1/2 -translate-y-1/2 text-sm text-text-muted font-mono">
                #
              </span>
              <input
                type="text"
                value={hexDraft}
                onChange={handleHexInput}
                onBlur={handleHexBlur}
                className="w-full h-8 rounded-md border border-border bg-bg pl-5 pr-2 text-sm text-text font-mono uppercase focus:outline-none focus:border-accent"
                maxLength={6}
                spellCheck={false}
              />
            </div>
            <div className="relative w-16">
              <input
                type="text"
                inputMode="numeric"
                value={opacityDraft}
                onChange={handleOpacityInput}
                onBlur={handleOpacityBlur}
                className="w-full h-8 rounded-md border border-border bg-bg pl-2 pr-6 text-sm text-text font-mono text-center focus:outline-none focus:border-accent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-sm text-text-muted font-mono">
                %
              </span>
            </div>
          </div>
          {isCustom && (
            <button
              type="button"
              onClick={() => {
                onReset();
                setIsOpen(false);
              }}
              className="text-xs text-text-muted hover:text-text transition-colors cursor-pointer text-left"
            >
              Reset to default
            </button>
          )}
        </div>
      )}
    </div>
  );
}
