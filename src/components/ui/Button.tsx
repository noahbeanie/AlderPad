import * as React from "react";
import { cn } from "../../lib/utils";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    | "primary"
    | "default"
    | "secondary"
    | "ghost"
    | "outline"
    | "link"
    | "destructive";
  size?: "xs" | "sm" | "md" | "lg" | "xl";
}

const buttonSizes = {
  xs: "h-6 px-2 text-xs", // 24px
  sm: "h-7 px-2.5 text-sm", // 28px
  md: "h-8 px-3 text-sm", // 32px
  lg: "h-9 px-4 text-sm", // 36px
  xl: "h-10 px-5 text-base", // 40px
};

const buttonVariants = {
  primary: "bg-accent text-text-inverse hover:bg-accent/90 rounded-lg",
  default: "bg-bg-muted text-text hover:bg-bg-emphasis rounded-lg",
  secondary: "bg-bg-muted text-text hover:bg-bg-emphasis rounded-lg",
  ghost: "hover:bg-bg-muted text-text-muted hover:text-text rounded-lg",
  outline:
    "border border-border bg-bg hover:bg-bg-muted text-text rounded-lg",
  link: "text-text-muted hover:text-text underline-offset-4 hover:underline",
  destructive:
    "bg-red-600 text-white hover:bg-red-700 dark:bg-red-600/90 dark:hover:bg-red-600 rounded-lg",
};

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", type = "button", ...props }, ref) => {
    return (
      <button
        type={type}
        className={cn(
          "inline-flex items-center justify-center whitespace-nowrap font-medium transition-colors",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-1 focus-visible:ring-offset-bg",
          "disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
          buttonSizes[size],
          buttonVariants[variant],
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button };
