import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Copy, Medal, Trophy } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { getSessionSummary } from "@/api/tracker";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useToast } from "@/components/ui/Toast";
import { cn, formatSessionDate } from "@/lib/utils";
import { PlayerChip } from "@/pages/live/PlayerChip";

export function SessionSummaryPage() {
  const { uuid = "" } = useParams<{ uuid: string }>();
  const { notify } = useToast();

  const { data, isLoading, isError } = useQuery({
    queryKey: ["session", uuid, "summary"],
    queryFn: () => getSessionSummary(uuid),
    enabled: Boolean(uuid),
  });

  if (isLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-canvas">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-brand-700 dark:border-brand-400 border-t-transparent" />
      </main>
    );
  }

  if (isError || !data) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6 bg-canvas">
        <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Summary unavailable
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            We couldn&apos;t find this session summary.
          </p>
          <Link to="/">
            <Button className="w-full">Go home</Button>
          </Link>
        </div>
      </main>
    );
  }

  const { session, leaderboard } = data;
  const podium = leaderboard.slice(0, 3);

  function copySummaryLink() {
    navigator.clipboard?.writeText(window.location.href);
    notify("Summary link copied");
  }

  return (
    <div className="min-h-screen bg-canvas pb-12">
      <header className="border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to={`/s/${session.uuid}`}
              aria-label="Back to live board"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                {session.club_name} · Summary
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {session.venue} · {formatSessionDate(session.date)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <Button variant="secondary" size="sm" onClick={copySummaryLink}>
              <Copy className="h-3.5 w-3.5" />
              Share
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 sm:px-6 py-8 space-y-6">
        {leaderboard.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Trophy className="h-6 w-6" />
            </div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              No finished matches yet
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Rankings will appear here as soon as the first match is scored.
            </p>
            <div className="pt-1">
              <Link to={`/s/${session.uuid}`}>
                <Button variant="secondary">Return to live board</Button>
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Top 3 Podium Cards */}
            {podium.length >= 3 && (
              <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {podium.map((row) => (
                  <div
                    key={row.player_id}
                    className={cn(
                      "rounded-2xl bg-white dark:bg-surface border p-5 shadow-2xs space-y-3",
                      row.rank === 1
                        ? "border-brand-600/30 ring-1 ring-brand-600/10 dark:border-brand-500/40 dark:ring-brand-500/15"
                        : "border-slate-200/90 dark:border-slate-800"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <Badge tone={row.rank === 1 ? "brand" : "neutral"}>
                        <Medal className="h-3 w-3" />#{row.rank}
                      </Badge>
                      <span className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {row.win_rate.toFixed(0)}%
                      </span>
                    </div>

                    <PlayerChip name={row.name} gender={row.gender} />

                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {row.wins}W – {row.losses}L · {row.games} game{row.games === 1 ? "" : "s"}
                    </div>
                  </div>
                ))}
              </section>
            )}

            {/* Full Standings Table */}
            <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <th className="px-4 py-3 text-left w-14">Rank</th>
                      <th className="px-4 py-3 text-left">Player</th>
                      <th className="px-3 py-3 text-right">Games</th>
                      <th className="px-3 py-3 text-right">W – L</th>
                      <th className="px-4 py-3 text-right w-40">Win Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {leaderboard.map((row) => (
                      <tr
                        key={row.player_id}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3 font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                          #{row.rank}
                        </td>
                        <td className="px-4 py-3">
                          <PlayerChip name={row.name} gender={row.gender} />
                        </td>
                        <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-300 tabular-nums">
                          {row.games}
                        </td>
                        <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {row.wins} – {row.losses}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-2.5">
                            <div className="hidden sm:block h-1.5 w-20 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-brand-600 dark:bg-brand-500"
                                style={{ width: `${Math.min(100, Math.max(0, row.win_rate))}%` }}
                              />
                            </div>
                            <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums w-12 text-right">
                              {row.win_rate.toFixed(0)}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
