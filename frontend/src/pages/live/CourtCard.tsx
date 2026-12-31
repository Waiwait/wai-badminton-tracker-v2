import { useEffect, useState } from "react";
import { CheckCircle2, Clock, PauseCircle, Play } from "lucide-react";

import type { Court } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { PlayerChip } from "./PlayerChip";

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function MatchTimer({ initialSeconds, startedAt }: { initialSeconds: number; startedAt: string }) {
  const [seconds, setSeconds] = useState(initialSeconds);

  useEffect(() => {
    setSeconds(initialSeconds);
  }, [initialSeconds, startedAt]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  if (seconds > 60 * 45) return null;

  const isLong = seconds >= 15 * 60;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-mono font-medium tabular-nums",
        isLong
          ? "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
          : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
      )}
    >
      <Clock className="h-3 w-3" />
      {formatTimer(seconds)}
    </span>
  );
}

interface CourtCardProps {
  court: Court;
  isAdmin: boolean;
  canStartNext: boolean;
  starting: boolean;
  disabling: boolean;
  onStartNext: (courtId: number) => void;
  onFinish: (court: Court) => void;
  onDisable: (courtId: number) => void;
}

export function CourtCard({
  court,
  isAdmin,
  canStartNext,
  starting,
  disabling,
  onStartNext,
  onFinish,
  onDisable,
}: CourtCardProps) {
  const match = court.match;

  return (
    <article
      className={cn(
        "rounded-2xl border bg-white dark:bg-surface p-4 sm:p-5 flex flex-col justify-between gap-4 transition-shadow",
        match
          ? "border-slate-200 dark:border-slate-800 shadow-xs"
          : court.active
            ? "border-slate-200/80 dark:border-slate-800 shadow-2xs"
            : "border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40"
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
            Court {court.number}
          </span>
          {match ? (
            <Badge tone="brand">In Play</Badge>
          ) : court.active ? (
            <Badge tone="neutral">Open</Badge>
          ) : (
            <Badge tone="neutral">Disabled</Badge>
          )}
        </div>

        {match && (
          <MatchTimer initialSeconds={match.elapsed_seconds} startedAt={match.started_at} />
        )}
      </div>

      {/* Body */}
      {match ? (
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl bg-slate-50/90 dark:bg-slate-900/75 border border-slate-100 dark:border-slate-800 p-3.5">
          <div className="space-y-1.5 min-w-0">
            {match.team1.map((p) => (
              <PlayerChip
                key={p.id}
                name={p.name}
                gender={p.gender}
                mu={isAdmin ? p.mu : null}
                skillTier={p.skill_tier}
                className="w-full"
              />
            ))}
          </div>

          <div className="px-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            vs
          </div>

          <div className="space-y-1.5 min-w-0">
            {match.team2.map((p) => (
              <PlayerChip
                key={p.id}
                name={p.name}
                gender={p.gender}
                mu={isAdmin ? p.mu : null}
                skillTier={p.skill_tier}
                className="w-full justify-end"
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl bg-slate-50/60 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800/80 py-6 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {court.active ? "Ready for next match" : "Court disabled"}
          </p>
          {court.active && isAdmin && !canStartNext && (
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
              Generate an upcoming match below
            </p>
          )}
        </div>
      )}

      {/* Actions (Admin only) */}
      {isAdmin && (
        <div className="flex items-center gap-2">
          {match ? (
            <Button className="w-full" onClick={() => onFinish(court)}>
              <CheckCircle2 className="h-4 w-4" />
              Finish & Score
            </Button>
          ) : court.active ? (
            <>
              {canStartNext && (
                <Button
                  className="flex-1"
                  loading={starting}
                  onClick={() => onStartNext(court.id)}
                >
                  <Play className="h-4 w-4" />
                  Start Next Match
                </Button>
              )}
              <Button
                variant="secondary"
                size={canStartNext ? "md" : "sm"}
                className={canStartNext ? "" : "w-full"}
                loading={disabling}
                onClick={() => onDisable(court.id)}
              >
                <PauseCircle className="h-4 w-4" />
                Disable
              </Button>
            </>
          ) : null}
        </div>
      )}
    </article>
  );
}
