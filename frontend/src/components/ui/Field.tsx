import type { InputHTMLAttributes, SelectHTMLAttributes } from "react";

import { cn } from "@/lib/utils";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export function Input({ label, hint, error, id, className, ...props }: InputProps) {
  const inputId = id || props.name;
  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={inputId}
          className="block text-sm font-medium text-slate-700 dark:text-slate-200"
        >
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={cn(
          "block w-full h-10 rounded-xl border bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400",
          "dark:bg-slate-900/90 dark:text-slate-100 dark:placeholder:text-slate-500",
          "transition-colors focus:outline-none focus:ring-4",
          error
            ? "border-rose-300 focus:border-rose-500 focus:ring-rose-500/15 dark:border-rose-500/60 dark:focus:border-rose-400 dark:focus:ring-rose-500/20"
            : "border-slate-200 focus:border-brand-600 focus:ring-brand-600/15 dark:border-slate-700 dark:focus:border-brand-400 dark:focus:ring-brand-400/20",
          className
        )}
        {...props}
      />
      {error ? (
        <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
      ) : hint ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
}

export function Select({ label, hint, id, className, children, ...props }: SelectProps) {
  const selectId = id || props.name;
  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={selectId}
          className="block text-sm font-medium text-slate-700 dark:text-slate-200"
        >
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={cn(
          "block w-full h-10 rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900",
          "dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-100",
          "transition-colors focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:focus:border-brand-400 dark:focus:ring-brand-400/20",
          className
        )}
        {...props}
      >
        {children}
      </select>
      {hint && <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}
