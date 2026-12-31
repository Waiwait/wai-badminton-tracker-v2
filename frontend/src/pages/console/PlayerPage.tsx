import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  History,
  Minus,
  Trophy,
  User,
} from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { getPlayerProfile, listClubPlayers } from "@/api/tracker";
import type {
  PlayerBrief,
  RatingHistoryPoint,
  SessionRatingHistoryPoint,
} from "@/api/types";
import { SkillTierIndicator } from "@/components/SkillTierIndicator";
import { Badge, GenderBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";
import { cn, formatSessionDate } from "@/lib/utils";

const MATCHES_PAGE_SIZE = 10;

type ChartGranularity = "game" | "session";

interface ChartDatum {
  key: string;
  mu: number;
  delta: number | null;
  label: string;
  sublabel: string;
  isBaseline?: boolean;
  won?: boolean | null;
}

function formatDelta(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "—";
  const num = typeof raw === "number" ? raw : Number(raw);
  if (Number.isNaN(num)) return "—";
  if (num > 0) return `+${num.toFixed(2)}`;
  if (num < 0) return num.toFixed(2);
  return "0.00";
}

function formatShortDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function buildChartSeries(
  history: RatingHistoryPoint[],
  sessionHistory: SessionRatingHistoryPoint[] | undefined,
  granularity: ChartGranularity
): ChartDatum[] {
  if (granularity === "game") {
    if (history.length === 0) return [];
    const first = history[0];
    const baseline: ChartDatum = {
      key: `start-${first.match_id}`,
      mu: Number(first.mu_before),
      delta: null,
      label: "Start",
      sublabel: `${formatShortDate(first.session_date)} · ${first.session_venue}`,
      isBaseline: true,
    };
    const points: ChartDatum[] = history.map((pt, idx) => ({
      key: `m-${pt.match_id}`,
      mu: Number(pt.mu_after),
      delta: Number(pt.mu_delta),
      label: `Game ${idx + 1}`,
      sublabel: `${formatShortDate(pt.session_date)} · ${pt.session_venue}`,
      won: pt.won,
    }));
    return [baseline, ...points];
  }

  // Prefer server-computed multi-year session history when available
  if (sessionHistory && sessionHistory.length > 0) {
    const firstSession = sessionHistory[0];
    const baseline: ChartDatum = {
      key: `session-start-${firstSession.session_id}`,
      mu: Number(firstSession.mu_start),
      delta: null,
      label: "Start",
      sublabel: `${formatShortDate(firstSession.session_date)} · ${firstSession.session_venue}`,
      isBaseline: true,
    };
    const sessionPoints: ChartDatum[] = sessionHistory.map((s) => ({
      key: `s-${s.session_id}`,
      mu: Number(s.mu_end),
      delta: Number(s.mu_delta),
      label: formatShortDate(s.session_date),
      sublabel: `${s.session_venue} · ${s.games} game${s.games === 1 ? "" : "s"}`,
    }));
    return [baseline, ...sessionPoints];
  }

  if (history.length === 0) return [];

  // Fallback: group chronological per-game points by session_id
  const grouped: {
    sessionId: number;
    date: string;
    venue: string;
    startMu: number;
    endMu: number;
    games: number;
    deltaSum: number;
  }[] = [];

  for (const pt of history) {
    const last = grouped[grouped.length - 1];
    if (last && last.sessionId === pt.session_id) {
      last.endMu = Number(pt.mu_after);
      last.games += 1;
      last.deltaSum += Number(pt.mu_delta);
    } else {
      grouped.push({
        sessionId: pt.session_id,
        date: pt.session_date,
        venue: pt.session_venue,
        startMu: Number(pt.mu_before),
        endMu: Number(pt.mu_after),
        games: 1,
        deltaSum: Number(pt.mu_delta),
      });
    }
  }

  const firstSession = grouped[0];
  const baseline: ChartDatum = {
    key: `session-start-${firstSession.sessionId}`,
    mu: firstSession.startMu,
    delta: null,
    label: "Start",
    sublabel: `${formatShortDate(firstSession.date)} · ${firstSession.venue}`,
    isBaseline: true,
  };

  const sessionPoints: ChartDatum[] = grouped.map((s) => ({
    key: `s-${s.sessionId}`,
    mu: s.endMu,
    delta: s.deltaSum,
    label: formatShortDate(s.date),
    sublabel: `${s.venue} · ${s.games} game${s.games === 1 ? "" : "s"}`,
  }));

  return [baseline, ...sessionPoints];
}

function RatingHistoryChart({
  history,
  sessionHistory,
  granularity,
}: {
  history: RatingHistoryPoint[];
  sessionHistory?: SessionRatingHistoryPoint[];
  granularity: ChartGranularity;
}) {
  const series = useMemo(
    () => buildChartSeries(history, sessionHistory, granularity),
    [history, sessionHistory, granularity]
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  if (series.length < 2) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 px-5 py-10 text-center space-y-1.5">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
          No rating changes recorded yet
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Completed matches will automatically plot your rating trajectory here.
        </p>
      </div>
    );
  }

  const activeIdx =
    selectedIndex !== null && selectedIndex < series.length
      ? selectedIndex
      : series.length - 1;
  const activePoint = series[activeIdx];

  const values = series.map((d) => d.mu);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const spread = Math.max(rawMax - rawMin, 1.5);
  const padY = spread * 0.18;
  const yMin = rawMin - padY;
  const yMax = rawMax + padY;

  const width = 640;
  const height = 210;
  const pad = { top: 16, right: 16, bottom: 26, left: 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const xAt = (idx: number) =>
    pad.left + (series.length === 1 ? plotW / 2 : (idx / (series.length - 1)) * plotW);
  const yAt = (val: number) =>
    pad.top + plotH - ((val - yMin) / (yMax - yMin || 1)) * plotH;

  const coords = series.map((d, idx) => ({
    x: xAt(idx),
    y: yAt(d.mu),
    datum: d,
    idx,
  }));

  const linePath = coords
    .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} L${coords[0].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;

  const gridTicks = [0, 0.5, 1].map((t) => {
    const val = yMin + (1 - t) * (yMax - yMin);
    return { y: pad.top + t * plotH, label: val.toFixed(1) };
  });

  const firstLabel = series[0].label;
  const midLabel = series.length > 2 ? series[Math.floor(series.length / 2)].label : null;
  const lastLabel = series[series.length - 1].label;

  return (
    <div className="space-y-3">
      {/* Interactive Point Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800 px-3.5 py-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {activePoint.label}
          </span>
          <span className="text-slate-500 dark:text-slate-400 truncate">
            {activePoint.sublabel}
          </span>
        </div>
        <div className="flex items-center gap-2 tabular-nums shrink-0">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            μ {activePoint.mu.toFixed(2)}
          </span>
          {activePoint.delta !== null && (
            <span
              className={cn(
                "inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold",
                activePoint.delta > 0
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : activePoint.delta < 0
                    ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              )}
            >
              {formatDelta(activePoint.delta)}
            </span>
          )}
        </div>
      </div>

      {/* Responsive SVG Chart */}
      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-48 sm:h-52 select-none"
          role="img"
          aria-label="Historic rating progression chart"
        >
          <defs>
            <linearGradient id="ratingAreaGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal grid lines + y-axis labels */}
          {gridTicks.map((tick) => (
            <g key={tick.label}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={tick.y}
                y2={tick.y}
                className="stroke-slate-200/80 dark:stroke-slate-800"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x={pad.left - 8}
                y={tick.y + 3.5}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
              >
                {tick.label}
              </text>
            </g>
          ))}

          {/* Area fill */}
          <path
            d={areaPath}
            fill="url(#ratingAreaGradient)"
            className="text-brand-600 dark:text-brand-400"
          />

          {/* Line stroke */}
          <path
            d={linePath}
            fill="none"
            className="stroke-brand-600 dark:stroke-brand-400"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Interactive points */}
          {coords.map(({ x, y, datum, idx }) => {
            const isSelected = idx === activeIdx;
            const showDot = series.length <= 40 || isSelected || idx === series.length - 1;
            const dotTone = datum.isBaseline
              ? "fill-slate-400 dark:fill-slate-500"
              : (datum.delta ?? 0) > 0
                ? "fill-emerald-500 dark:fill-emerald-400"
                : (datum.delta ?? 0) < 0
                  ? "fill-rose-500 dark:fill-rose-400"
                  : "fill-brand-600 dark:fill-brand-400";

            return (
              <g
                key={datum.key}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => setSelectedIndex(idx)}
                className="cursor-pointer"
              >
                <circle cx={x} cy={y} r={10} fill="transparent" />
                {isSelected && (
                  <circle
                    cx={x}
                    cy={y}
                    r={6.5}
                    className="fill-brand-500/20 dark:fill-brand-400/25"
                  />
                )}
                {showDot && (
                  <circle
                    cx={x}
                    cy={y}
                    r={isSelected ? 4 : 2.8}
                    className={cn(
                      dotTone,
                      "stroke-white dark:stroke-slate-900"
                    )}
                    strokeWidth="1.5"
                  />
                )}
              </g>
            );
          })}

          {/* X-axis labels */}
          <text
            x={pad.left}
            y={height - 6}
            textAnchor="start"
            className="fill-slate-400 dark:fill-slate-500 text-[10px]"
          >
            {firstLabel}
          </text>
          {midLabel && (
            <text
              x={pad.left + plotW / 2}
              y={height - 6}
              textAnchor="middle"
              className="fill-slate-400 dark:fill-slate-500 text-[10px]"
            >
              {midLabel}
            </text>
          )}
          <text
            x={width - pad.right}
            y={height - 6}
            textAnchor="end"
            className="fill-slate-400 dark:fill-slate-500 text-[10px]"
          >
            {lastLabel}
          </text>
        </svg>
      </div>
    </div>
  );
}

function MatchTeamNames({
  players,
  highlightPlayerId,
  alignRight = false,
}: {
  players: PlayerBrief[];
  highlightPlayerId: number;
  alignRight?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0",
        alignRight && "sm:justify-end"
      )}
    >
      {players.map((p, idx) => (
        <span key={p.id} className="inline-flex items-center gap-1.5 min-w-0">
          {idx > 0 && (
            <span className="text-slate-300 dark:text-slate-600 text-xs">&amp;</span>
          )}
          <SkillTierIndicator tier={p.skill_tier} size="sm" />
          <span
            className={cn(
              "truncate text-sm",
              p.id === highlightPlayerId
                ? "font-semibold text-slate-900 dark:text-slate-100"
                : "text-slate-600 dark:text-slate-300"
            )}
          >
            {p.name}
          </span>
        </span>
      ))}
    </div>
  );
}

export function PlayerPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { isAdminOf, getMembership } = useAuth();

  const isAdmin = isAdminOf(slug);
  const membership = getMembership(slug);
  const linkedPlayer = membership?.linked_player ?? null;

  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [granularity, setGranularity] = useState<ChartGranularity>("game");

  const { data: clubPlayersPage } = useQuery({
    queryKey: ["club", slug, "players", "selector"],
    queryFn: () => listClubPlayers(slug, { pageSize: 200 }),
    enabled: isAdmin,
  });
  const clubPlayers = clubPlayersPage?.items ?? [];

  // For admins without a linked player, default to the first club player once loaded
  const effectivePlayerId =
    selectedPlayerId ??
    linkedPlayer?.id ??
    (isAdmin && clubPlayers.length > 0 ? clubPlayers[0].id : null);

  const {
    data: profile,
    isLoading,
    isFetching,
  } = useQuery({
    queryKey: ["club", slug, "player-profile", effectivePlayerId, page, MATCHES_PAGE_SIZE],
    queryFn: () =>
      getPlayerProfile(slug, {
        playerId: isAdmin && effectivePlayerId != null ? effectivePlayerId : undefined,
        page,
        pageSize: MATCHES_PAGE_SIZE,
      }),
    enabled: !isAdmin || linkedPlayer !== null || clubPlayers.length > 0 || selectedPlayerId !== null,
  });

  const handlePlayerChange = (nextId: string) => {
    const parsed = nextId ? Number(nextId) : null;
    setSelectedPlayerId(parsed);
    setPage(1);
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 animate-pulse space-y-3">
          <div className="h-5 w-36 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-4 w-64 rounded bg-slate-100 dark:bg-slate-800/70" />
        </div>
      </div>
    );
  }

  const player = profile?.player ?? null;
  const ratingHistory = profile?.rating_history ?? [];
  const matchesPage = profile?.matches;
  const matches = matchesPage?.items ?? [];
  const totalMatches = matchesPage?.total ?? 0;
  const totalPages = matchesPage?.total_pages ?? 1;
  const currentPage = matchesPage?.page ?? page;
  const hasPrevious = matchesPage?.has_previous ?? currentPage > 1;
  const hasNext = matchesPage?.has_next ?? currentPage < totalPages;

  if (!player) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Player</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Track your rating history, recent matches, and per-game gains and losses.
          </p>
        </div>

        <div className="mx-auto max-w-md rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-6 text-center space-y-4 shadow-xs">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
            <User className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {isAdmin && clubPlayers.length === 0
                ? "No club players yet"
                : "No player profile linked yet"}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {isAdmin
                ? "Add players or link your account in Members to view rating history and match logs."
                : "Ask a club admin to link your account in Members to view your rating history and match log."}
            </p>
          </div>
          {isAdmin && (
            <Link to={`/c/${slug}/members`} className="block">
              <Button className="w-full">Open Members</Button>
            </Link>
          )}
        </div>
      </div>
    );
  }

  const recentDeltaNum =
    player.recent_mu_delta !== null ? Number(player.recent_mu_delta) : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <SkillTierIndicator tier={player.skill_tier} size="lg" />
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 truncate">
              {player.name}
            </h1>
            <GenderBadge gender={player.gender} />
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Historic rating changes, match history, and per-game gains and losses.
          </p>
        </div>

        {isAdmin && clubPlayers.length > 1 && (
          <div className="sm:w-56 shrink-0">
            <label htmlFor="player_profile_select" className="sr-only">
              Select club player
            </label>
            <select
              id="player_profile_select"
              aria-label="Select club player"
              value={String(player.id)}
              onChange={(e) => handlePlayerChange(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 px-3 text-sm font-medium text-slate-800 dark:text-slate-100 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none cursor-pointer"
            >
              {clubPlayers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {linkedPlayer?.id === p.id ? " (You)" : ""}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Overview Stats */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Current rating
          </div>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {player.mu}
            </span>
            {recentDeltaNum !== null && (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums",
                  recentDeltaNum > 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : recentDeltaNum < 0
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-slate-400 dark:text-slate-500"
                )}
                title="Net rating change in most recent tracked session"
              >
                {recentDeltaNum > 0 ? (
                  <ArrowUpRight className="h-3.5 w-3.5" />
                ) : recentDeltaNum < 0 ? (
                  <ArrowDownRight className="h-3.5 w-3.5" />
                ) : (
                  <Minus className="h-3 w-3" />
                )}
                {formatDelta(recentDeltaNum)}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500">
            {recentDeltaNum !== null ? "Last session net change" : "OpenSkill μ"}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Games played
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {player.games_played}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500">
            Completed matches
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Record
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {player.wins}W – {player.losses}L
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500">
            All-time club record
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs space-y-2">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Win rate
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {player.games_played > 0 ? `${player.win_rate.toFixed(0)}%` : "—"}
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-brand-600 dark:bg-brand-500 transition-all"
              style={{
                width: `${player.games_played > 0 ? Math.min(100, Math.max(0, player.win_rate)) : 0}%`,
              }}
            />
          </div>
        </div>
      </section>

      {/* Historic Rating Changes */}
      <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Rating history
            </h2>
          </div>

          <div
            role="tablist"
            aria-label="Rating history granularity"
            className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800/90 p-1 self-start"
          >
            {(
              [
                { id: "game", label: "By game" },
                { id: "session", label: "By session" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={granularity === opt.id}
                onClick={() => setGranularity(opt.id)}
                className={cn(
                  "rounded-lg px-3 py-1 text-xs font-medium transition-all cursor-pointer",
                  granularity === opt.id
                    ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <RatingHistoryChart
          history={ratingHistory}
          sessionHistory={profile?.session_rating_history}
          granularity={granularity}
        />
      </section>

      {/* Paginated Match History */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Match history
            </h2>
          </div>
          <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
            {totalMatches} {totalMatches === 1 ? "match" : "matches"}
          </span>
        </div>

        {matches.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-8 text-center space-y-2">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Trophy className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              No matches played yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Finished matches will appear here with scores and rating gains or losses.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
            {matches.map((match) => {
              const deltaNum = match.mu_delta !== null ? Number(match.mu_delta) : null;
              const outcomeTone =
                match.outcome === "win"
                  ? "brand"
                  : match.outcome === "loss"
                    ? "rose"
                    : match.outcome === "cancelled"
                      ? "amber"
                      : "neutral";
              const outcomeLabel =
                match.outcome === "win"
                  ? "Win"
                  : match.outcome === "loss"
                    ? "Loss"
                    : match.outcome === "cancelled"
                      ? "Cancelled"
                      : "Draw";

              return (
                <article
                  key={match.match_id}
                  className={cn(
                    "px-4 sm:px-5 py-3.5 space-y-2.5",
                    match.cancelled && "opacity-65"
                  )}
                >
                  {/* Top metadata + per-game rating delta */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <Badge tone={outcomeTone}>{outcomeLabel}</Badge>
                      <Badge tone="neutral">C{match.court_number}</Badge>
                      <Link
                        to={`/s/${match.session_uuid}/summary`}
                        className="inline-flex items-center gap-1 hover:text-brand-700 dark:hover:text-brand-300 transition-colors"
                      >
                        <Calendar className="h-3 w-3" />
                        <span>{formatSessionDate(match.session_date)}</span>
                        <span>·</span>
                        <span className="truncate max-w-44">{match.session_venue}</span>
                      </Link>
                    </div>

                    <div className="flex items-center gap-2 tabular-nums">
                      {deltaNum !== null ? (
                        <>
                          {match.mu_before !== null && match.mu_after !== null && (
                            <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500">
                              {match.mu_before} → {match.mu_after}
                            </span>
                          )}
                          <span
                            className={cn(
                              "inline-flex items-center gap-0.5 rounded-lg px-2 py-0.5 text-xs font-semibold",
                              deltaNum > 0
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                                : deltaNum < 0
                                  ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                            )}
                          >
                            {deltaNum > 0 ? (
                              <ArrowUpRight className="h-3 w-3" />
                            ) : deltaNum < 0 ? (
                              <ArrowDownRight className="h-3 w-3" />
                            ) : null}
                            {formatDelta(deltaNum)}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                      )}
                    </div>
                  </div>

                  {/* Teams & score */}
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <MatchTeamNames
                      players={match.team1}
                      highlightPlayerId={player.id}
                    />
                    <div className="flex items-center sm:justify-center">
                      <span className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                        {match.team1_score} – {match.team2_score}
                      </span>
                    </div>
                    <MatchTeamNames
                      players={match.team2}
                      highlightPlayerId={player.id}
                      alignRight
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Pagination Bar */}
        {totalPages > 1 && (
          <nav
            aria-label="Match history pagination"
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
    </div>
  );
}
