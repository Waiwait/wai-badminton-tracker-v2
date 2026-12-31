import type { SkillTier } from "@/api/types";
import { cn } from "@/lib/utils";

interface SkillTierIndicatorProps {
  tier?: SkillTier | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const BAR_SIZE: Record<"sm" | "md" | "lg", string> = {
  sm: "h-3.5 w-[3.5px]",
  md: "h-4 w-1",
  lg: "h-5 w-[5px]",
};

const DIAMOND_SIZE: Record<"sm" | "md" | "lg", string> = {
  sm: "h-3 w-3",
  md: "h-3.5 w-3.5",
  lg: "h-4 w-4",
};

const BAR_TONE: Record<Exclude<SkillTier, "black_diamond">, string> = {
  green: "bg-emerald-500 dark:bg-emerald-400",
  blue: "bg-blue-500 dark:bg-blue-400",
  red: "bg-red-500 dark:bg-red-500",
  black:
    "bg-zinc-950 ring-1 ring-zinc-900/20 dark:bg-zinc-950 dark:ring-zinc-400/75",
};

/**
 * Subtle, intentionally text-free visual indicator for a player's club-relative
 * skill tier (green / blue / red / black vertical pill bar, or black diamond).
 */
export function SkillTierIndicator({
  tier,
  size = "sm",
  className,
}: SkillTierIndicatorProps) {
  if (!tier) return null;

  if (tier === "black_diamond") {
    return (
      <span
        aria-hidden="true"
        data-skill-tier={tier}
        className={cn("inline-flex shrink-0 items-center justify-center", className)}
      >
        <svg
          viewBox="0 0 12 12"
          fill="none"
          className={cn(DIAMOND_SIZE[size], "drop-shadow-[0_0.5px_1px_rgba(0,0,0,0.25)]")}
        >
          <polygon
            points="6,0.75 11.25,6 6,11.25 0.75,6"
            className="fill-zinc-950 stroke-zinc-600 dark:fill-zinc-950 dark:stroke-zinc-300"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          <polygon
            points="6,2.9 8.7,6 6,9.1 3.3,6"
            className="fill-zinc-800/80 dark:fill-zinc-700/70"
          />
        </svg>
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      data-skill-tier={tier}
      className={cn(
        "inline-block shrink-0 rounded-full",
        BAR_SIZE[size],
        BAR_TONE[tier],
        className
      )}
    />
  );
}
