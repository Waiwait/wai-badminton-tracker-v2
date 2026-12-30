import type { Gender } from "@/api/types";
import { cn } from "@/lib/utils";

interface PlayerChipProps {
  name: string;
  gender: Gender;
  mu?: string | null;
  compact?: boolean;
  className?: string;
}

export function PlayerChip({ name, gender, mu, compact = false, className }: PlayerChipProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 min-w-0",
        compact ? "text-xs" : "text-sm",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          gender === "F" ? "bg-rose-400" : "bg-sky-400"
        )}
      />
      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{name}</span>
      {mu !== null && mu !== undefined && (
        <span className="text-[11px] font-normal text-slate-400 dark:text-slate-400 tabular-nums shrink-0">
          {mu}
        </span>
      )}
    </span>
  );
}
