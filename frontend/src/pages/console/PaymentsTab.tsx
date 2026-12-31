import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, CreditCard, Search, Settings } from "lucide-react";
import { Link } from "react-router-dom";

import { ApiError } from "@/api/client";
import { getClubPayments, togglePayment } from "@/api/tracker";
import type { PaymentReport } from "@/api/types";
import { SkillTierIndicator } from "@/components/SkillTierIndicator";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { cn, formatGbp } from "@/lib/utils";

const PAYMENTS_PAGE_SIZE = 50;

function formatMonthLabel(year: number, month: number): string {
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
}

function formatDayShort(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

interface PaymentsTabProps {
  slug: string;
}

export function PaymentsTab({ slug }: PaymentsTabProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { getMembership } = useAuth();

  const membership = getMembership(slug);
  const paymentsEnabled = Boolean(membership?.club.payments_enabled);

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const trimmedSearch = search.trim();
  const queryKey = [
    "club",
    slug,
    "payments",
    year,
    month,
    unpaidOnly,
    trimmedSearch,
    page,
    PAYMENTS_PAGE_SIZE,
  ];

  const { data: report, isLoading, isFetching } = useQuery({
    queryKey,
    queryFn: () =>
      getClubPayments(slug, {
        year,
        month,
        unpaidOnly,
        q: trimmedSearch || undefined,
        page,
        pageSize: PAYMENTS_PAGE_SIZE,
      }),
    enabled: paymentsEnabled,
  });

  const toggleMutation = useMutation({
    mutationFn: (playerSessionId: number) => togglePayment(slug, playerSessionId),
    onMutate: async (playerSessionId) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<PaymentReport>(queryKey);
      if (previous) {
        let totalDeltaUnpaid = 0;
        const nextPlayers = previous.players.map((row) => {
          let deltaUnpaid = 0;
          const cells = row.cells.map((cell) => {
            if (cell.player_session_id !== playerSessionId) return cell;
            const nextPaid = !cell.paid;
            deltaUnpaid = nextPaid ? -1 : 1;
            totalDeltaUnpaid += deltaUnpaid;
            return {
              ...cell,
              paid: nextPaid,
              payment_method: nextPaid ? ("manual" as const) : ("" as const),
            };
          });
          return {
            ...row,
            unpaid_sessions: Math.max(0, row.unpaid_sessions + deltaUnpaid),
            cells,
          };
        });
        queryClient.setQueryData<PaymentReport>(queryKey, {
          ...previous,
          players: nextPlayers,
          total_unpaid:
            previous.total_unpaid !== undefined
              ? Math.max(0, previous.total_unpaid + totalDeltaUnpaid)
              : undefined,
        });
      }
      return { previous };
    },
    onError: (err, _, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(queryKey, ctx.previous);
      }
      notify(err instanceof ApiError ? err.message : "Could not update payment", "error");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      queryClient.invalidateQueries({ queryKey: ["session"] });
    },
  });

  function goPrevMonth() {
    setPage(1);
    if (month === 1) {
      setYear((y) => y - 1);
      setMonth(12);
    } else {
      setMonth((m) => m - 1);
    }
  }

  function goNextMonth() {
    setPage(1);
    if (month === 12) {
      setYear((y) => y + 1);
      setMonth(1);
    } else {
      setMonth((m) => m + 1);
    }
  }

  if (!paymentsEnabled) {
    return (
      <div className="mx-auto max-w-md rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-6 text-center space-y-4 shadow-xs">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
          <CreditCard className="h-5 w-5" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Session payments are turned off
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Turn on Future sessions &amp; sign-ups and Session payments in Club Settings to track
            attendance fees here.
          </p>
        </div>
        <Link to={`/c/${slug}/settings`} className="block">
          <Button className="w-full">
            <Settings className="h-4 w-4" />
            Open Club Settings
          </Button>
        </Link>
      </div>
    );
  }

  const totalUnpaid =
    report?.total_unpaid ??
    (report?.players ?? []).reduce((sum, p) => sum + p.unpaid_sessions, 0);
  const currentPage = report?.page ?? page;
  const totalPages = report?.total_pages ?? 1;
  const hasPrevious = report?.has_previous ?? currentPage > 1;
  const hasNext = report?.has_next ?? currentPage < totalPages;

  return (
    <section className="space-y-4">
      {/* Month selector, summary badges & unpaid filter */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={goPrevMonth} aria-label="Previous month">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-36 text-center text-sm font-semibold text-slate-800 dark:text-slate-200">
              {formatMonthLabel(year, month)}
            </span>
            <Button variant="secondary" size="sm" onClick={goNextMonth} aria-label="Next month">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <Badge tone="neutral">{report?.sessions.length ?? 0} sessions</Badge>
          {totalUnpaid > 0 ? (
            <Badge tone="amber">{totalUnpaid} unpaid</Badge>
          ) : (
            <Badge tone="brand">All settled</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-52">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
            <input
              type="search"
              aria-label="Search payments by member"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Filter member..."
              className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={unpaidOnly}
              onChange={(e) => {
                setUnpaidOnly(e.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-brand-700 dark:accent-brand-500 text-brand-700 focus:ring-brand-600 cursor-pointer"
            />
            Show unpaid only
          </label>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-sm text-slate-400 dark:text-slate-500 text-center">
            Loading payment report...
          </div>
        ) : !report || report.players.length === 0 ? (
          <div className="p-10 text-center space-y-1">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {trimmedSearch
                ? "No matching members this month"
                : unpaidOnly
                  ? "No unpaid sessions this month"
                  : "No attended sessions this month"}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {trimmedSearch
                ? "Try a different search term or clear the filter."
                : "Members appear automatically once they sign up for a priced session or complete at least one game."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="sticky left-0 z-10 bg-slate-50 dark:bg-slate-900 px-4 py-3 text-left min-w-44">
                    Member
                  </th>
                  {report.sessions.map((s) => {
                    const priceLabel =
                      s.price && Number(s.price) > 0 ? formatGbp(s.price) : null;
                    return (
                      <th
                        key={s.id}
                        className="px-3 py-3 text-center whitespace-nowrap min-w-24"
                        title={priceLabel ? `${s.venue} (${priceLabel})` : s.venue}
                      >
                        <div>{formatDayShort(s.date)}</div>
                        {priceLabel && (
                          <div className="text-[10px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">
                            {priceLabel}
                          </div>
                        )}
                      </th>
                    );
                  })}
                  <th className="px-4 py-3 text-right whitespace-nowrap">Unpaid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.players.map((row) => (
                  <tr
                    key={row.player_id}
                    className="group hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="sticky left-0 z-10 bg-white dark:bg-surface group-hover:bg-slate-50/60 dark:group-hover:bg-slate-800/40 px-4 py-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap transition-colors">
                      <span className="inline-flex items-center gap-2">
                        <SkillTierIndicator tier={row.skill_tier} size="sm" />
                        <span>{row.name}</span>
                      </span>
                    </td>

                    {row.cells.map((cell) => {
                      const cellTooltipParts: string[] = [];
                      if (cell.payment_reference) {
                        cellTooltipParts.push(`Ref: ${cell.payment_reference}`);
                      }
                      if (cell.paid) {
                        cellTooltipParts.push(
                          cell.payment_method === "monzo"
                            ? "Confirmed via Monzo"
                            : "Marked paid manually"
                        );
                      } else if (cell.player_session_id) {
                        cellTooltipParts.push("Payment pending");
                      }
                      const cellTitle = cellTooltipParts.join(" · ") || undefined;

                      return (
                        <td
                          key={cell.session_id}
                          className="px-3 py-3 text-center"
                          title={cellTitle}
                        >
                          {cell.player_session_id ? (
                            <div className="inline-flex flex-col items-center gap-0.5">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={cell.paid}
                                  aria-label={`Mark ${row.name} ${cell.paid ? "unpaid" : "paid"}`}
                                  onClick={() => toggleMutation.mutate(cell.player_session_id!)}
                                  className={cn(
                                    "inline-flex h-6 w-6 items-center justify-center rounded-lg border transition-all cursor-pointer",
                                    cell.paid
                                      ? "border-brand-700 bg-brand-700 dark:border-brand-500 dark:bg-brand-600 text-white shadow-2xs"
                                      : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-transparent hover:border-brand-500 dark:hover:border-brand-400"
                                  )}
                                >
                                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                                </button>
                                <span
                                  className="text-xs text-slate-400 dark:text-slate-500 tabular-nums w-4 text-left"
                                  title="Games played"
                                >
                                  {cell.games_played}
                                </span>
                              </div>
                              {cell.paid && cell.payment_method === "monzo" && (
                                <span className="text-[10px] font-medium text-brand-700 dark:text-brand-300">
                                  Monzo
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-700">—</span>
                          )}
                        </td>
                      );
                    })}

                    <td className="px-4 py-3 text-right tabular-nums">
                      {row.unpaid_sessions > 0 ? (
                        <Badge tone="amber">{row.unpaid_sessions}</Badge>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">0</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <nav
          aria-label="Payments pagination"
          className="flex items-center justify-between gap-3 pt-1"
        >
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Page {currentPage} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!hasPrevious || isFetching}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!hasNext || isFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </nav>
      )}
    </section>
  );
}
