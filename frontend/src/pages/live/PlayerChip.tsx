import type { Gender, SkillTier } from "@/api/types";
import { SkillTierIndicator } from "@/components/SkillTierIndicator";
import { cn } from "@/lib/utils";

interface PlayerChipProps {
  name: string;
  gender: Gender;
  mu?: string | null;
  skillTier?: SkillTier | null;
  compact?: boolean;
  className?: string;
}

export function PlayerChip({
  name,
  gender,
  mu,
  skillTier,
  compact = false,
  className,
}: PlayerChipProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 min-w-0",
        compact ? "text-xs" : "text-sm",
        className
      )}
    >
      <SkillTierIndicator tier={skillTier} size="sm" />
      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{name}</span>
      <span
        aria-hidden="true"
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          gender === "F" ? "bg-rose-400" : "bg-sky-400"
        )}
      />
      {mu !== null && mu !== undefined && (
        <span className="text-[11px] font-normal text-slate-400 dark:text-slate-400 tabular-nums shrink-0">
          {mu}
        </span>
      )}
    </span>
  );
}
