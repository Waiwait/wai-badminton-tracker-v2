import { Moon, Sun } from "lucide-react";

import { useTheme } from "@/context/ThemeContext";
import { cn } from "@/lib/utils";

interface ThemeToggleProps {
  variant?: "icon" | "sidebar";
  className?: string;
}

export function ThemeToggle({ variant = "icon", className }: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";

  if (variant === "sidebar") {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={label}
        title={label}
        className={cn(
          "w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors cursor-pointer",
          "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
          "dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100",
          className
        )}
      >
        <span className="flex items-center gap-2.5">
          {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          {isDark ? "Light mode" : "Dark mode"}
        </span>
        <span className="text-[11px] text-slate-400 dark:text-slate-500">
          {isDark ? "On: Dark" : "On: Light"}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer",
        "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
        "dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100",
        "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-400/30 dark:focus-visible:ring-slate-500/40",
        className
      )}
    >
      {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}
