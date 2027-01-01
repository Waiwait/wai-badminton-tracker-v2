import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  History,
  LayoutGrid,
  Link2,
  LogIn,
  Play,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { ApiError } from "@/api/client";
import {
  addCourt,
  cancelSessionSignup,
  clearQueue,
  disableCourt,
  finishMatch,
  generateQueue,
  getSessionHistory,
  getSessionState,
  regenerateQueue,
  signUpForSession,
  startMatchOnCourt,
  updateClubSession,
} from "@/api/tracker";
import type { Court, SessionInfo, SessionState, UpcomingMatch } from "@/api/types";
import { SessionPaymentBanner } from "@/components/SessionPaymentBanner";
import { SessionPaymentModal } from "@/components/SessionPaymentModal";
import { SkillTierIndicator } from "@/components/SkillTierIndicator";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import {
  cn,
  copyTextToClipboard,
  formatGbp,
  formatSessionDate,
  formatSessionTimeRange,
  getSessionShareUrl,
} from "@/lib/utils";
import { AddSessionPlayersModal } from "./AddSessionPlayersModal";
import { AdminControlsPanel } from "./AdminControlsPanel";
import { CourtCard } from "./CourtCard";
import { PlayerChip } from "./PlayerChip";
import { ScoreMatchModal } from "./ScoreMatchModal";

type MobileTab = "courts" | "players" | "tools" | "history";

export function LiveSessionPage() {
  const { uuid = "" } = useParams<{ uuid: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [mobileTab, setMobileTab] = useState<MobileTab>("courts");
  const [adminPanelTab, setAdminPanelTab] = useState<"players" | "pairs" | "swap">("players");
  const [scoringCourt, setScoringCourt] = useState<Court | null>(null);
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentModalFallback, setPaymentModalFallback] = useState<SessionInfo | null>(null);
  const [browseAllHistory, setBrowseAllHistory] = useState(false);
  const [historyPageNum, setHistoryPageNum] = useState(1);

  const queryKey = ["session", uuid, "state"];

  const {
    data: state,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: () => getSessionState(uuid),
    enabled: Boolean(uuid),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data?.session.viewer_payment?.status === "pending") return 5_000;
      return data?.session.active ? 8_000 : false;
    },
    refetchIntervalInBackground: false,
  });

  const {
    data: pagedHistory,
    isFetching: historyFetching,
  } = useQuery({
    queryKey: ["session", uuid, "history", historyPageNum, 25],
    queryFn: () => getSessionHistory(uuid, { page: historyPageNum, pageSize: 25 }),
    enabled: Boolean(uuid) && browseAllHistory,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey });
    if (browseAllHistory) {
      queryClient.invalidateQueries({ queryKey: ["session", uuid, "history"] });
    }
  };

  const addCourtMutation = useMutation({
    mutationFn: () => addCourt(uuid),
    onSuccess: (court) => {
      invalidate();
      notify(`Court ${court.number} ready`);
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not add court", "error"),
  });

  const disableCourtMutation = useMutation({
    mutationFn: (courtId: number) => disableCourt(uuid, courtId),
    onSuccess: (court) => {
      invalidate();
      notify(`Court ${court.number} disabled`);
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not disable court", "error"),
  });

  const startMatchMutation = useMutation({
    mutationFn: (courtId: number) => startMatchOnCourt(uuid, courtId),
    onSuccess: () => {
      invalidate();
      notify("Match started on court");
    },
    onError: (err) => {
      invalidate();
      notify(err instanceof ApiError ? err.message : "Could not start match", "error");
    },
  });

  const finishMatchMutation = useMutation({
    mutationFn: ({
      matchId,
      team1Score,
      team2Score,
    }: {
      matchId: number;
      team1Score: number;
      team2Score: number;
    }) => finishMatch(uuid, matchId, team1Score, team2Score),
    onSuccess: (res) => {
      invalidate();
      setScoringCourt(null);
      notify(
        res.cancelled
          ? `Court ${res.court_number} cancelled (below 10 points)`
          : `Court ${res.court_number} finished (${res.team1_score}–${res.team2_score})`
      );
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not finish match", "error"),
  });

  const generateQueueMutation = useMutation({
    mutationFn: (queueNumber: number) => generateQueue(uuid, queueNumber),
    onSuccess: (res) => {
      invalidate();
      notify(`Generated Queue ${res.queue_number + 1} (${res.generated_count} options)`);
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not generate match", "error"),
  });

  const regenerateQueueMutation = useMutation({
    mutationFn: (upcomingId: number) => regenerateQueue(uuid, upcomingId),
    onSuccess: (res) => {
      invalidate();
      notify(
        res.remaining_count > 0
          ? `Switched to next match (${res.remaining_count} remaining)`
          : "No more alternatives — generate again when more players finish"
      );
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not regenerate match", "error"),
  });

  const clearQueueMutation = useMutation({
    mutationFn: (queueNumber: number) => clearQueue(uuid, queueNumber),
    onSuccess: () => {
      invalidate();
      notify("Upcoming match cleared");
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not clear queue", "error"),
  });

  const signUpMutation = useMutation({
    mutationFn: () => signUpForSession(uuid),
    onSuccess: (updated) => {
      queryClient.setQueryData<SessionState>(queryKey, (prev) =>
        prev ? { ...prev, session: updated } : prev
      );
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["club", updated.club_slug, "sessions"] });
      queryClient.invalidateQueries({ queryKey: ["club", updated.club_slug, "payments"] });
      if (updated.viewer_payment?.status === "pending") {
        setPaymentModalFallback(updated);
        setPaymentModalOpen(true);
      } else {
        notify("Signed up! You're on the sign-ups list.");
      }
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not sign up", "error"),
  });

  const cancelSignUpMutation = useMutation({
    mutationFn: () => cancelSessionSignup(uuid),
    onSuccess: (updated) => {
      queryClient.setQueryData<SessionState>(queryKey, (prev) =>
        prev ? { ...prev, session: updated } : prev
      );
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["club", updated.club_slug, "sessions"] });
      queryClient.invalidateQueries({ queryKey: ["club", updated.club_slug, "payments"] });
      notify("Sign-up cancelled");
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not cancel sign-up", "error"),
  });

  const startLiveMutation = useMutation({
    mutationFn: (clubSlug: string) => updateClubSession(clubSlug, uuid, { active: true }),
    onSuccess: () => {
      invalidate();
      notify("Session started live");
    },
    onError: (err) =>
      notify(err instanceof ApiError ? err.message : "Could not start session", "error"),
  });

  if (isLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-canvas">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-brand-700 dark:border-brand-400 border-t-transparent" />
      </main>
    );
  }

  if (isError || !state) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6 bg-canvas">
        <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Session not found
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            This session link may be invalid or no longer available.
          </p>
          <Link to="/">
            <Button className="w-full">Go home</Button>
          </Link>
        </div>
      </main>
    );
  }

  const { session, is_admin: isAdmin } = state;
  const isClubMember = Boolean(isAdmin || state.is_club_member);
  const hasLinkedPlayer = Boolean(state.has_linked_player);
  const sessionStatus = session.status ?? (session.active ? "live" : "past");
  const signupsEnabled = Boolean(session.session_signups_enabled);
  const isSignupOpen = signupsEnabled && (session.signup_open ?? true);
  const isSignedUp = Boolean(session.is_signed_up);
  const playerCount = session.player_count ?? state.waiting_players.length + state.paused_players.length;
  const isFull = session.max_players != null && playerCount >= session.max_players;
  const formattedStartTime = formatSessionTimeRange(session.start_time, session.duration_minutes);
  const formattedPrice =
    session.price && Number(session.price) > 0 ? formatGbp(session.price) : null;
  const viewerPaid = session.viewer_payment?.status === "paid";

  const upcomingBySlot = new Map<number, UpcomingMatch>();
  for (const up of state.upcoming_matches) {
    upcomingBySlot.set(up.queue_number, up);
  }
  const hasQueue0 = upcomingBySlot.has(0);
  const visibleSlots = [0];
  if (hasQueue0) visibleSlots.push(1);
  if (upcomingBySlot.has(1)) visibleSlots.push(2);

  // All player IDs already in this session (active + queued + waiting + paused)
  const existingSessionPlayerIds = new Set<number>([
    ...state.waiting_players.map((p) => p.player_id),
    ...state.paused_players.map((p) => p.player_id),
    ...state.courts.flatMap((c) =>
      c.match ? [...c.match.team1, ...c.match.team2].map((p) => p.id) : []
    ),
    ...state.upcoming_matches.flatMap((u) => [...u.team1, ...u.team2].map((p) => p.id)),
  ]);

  const showCourtsSection = mobileTab === "courts";
  const showHistorySection = mobileTab === "history";

  return (
    <div className="min-h-screen bg-canvas pb-20 lg:pb-10">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-surface/95 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {isClubMember && (
              <Link
                to={`/c/${session.club_slug}/sessions`}
                aria-label="Back to club sessions"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                  {session.club_name}
                </h1>
                <Badge
                  tone={
                    sessionStatus === "live"
                      ? "brand"
                      : sessionStatus === "upcoming"
                        ? "sky"
                        : "neutral"
                  }
                >
                  {sessionStatus === "live"
                    ? "Live"
                    : sessionStatus === "upcoming"
                      ? "Upcoming"
                      : "Ended"}
                </Badge>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {session.venue} · {formatSessionDate(session.date)}
                {formattedStartTime ? ` · ${formattedStartTime}` : ""}
                {formattedPrice ? ` · ${formattedPrice}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!user && sessionStatus === "live" && (
              <Link to={`/login?next=${encodeURIComponent(`/s/${session.uuid}`)}`}>
                <Button size="sm">
                  <LogIn className="h-3.5 w-3.5" />
                  <span>Sign in</span>
                </Button>
              </Link>
            )}

            {sessionStatus === "live" &&
              isClubMember &&
              hasLinkedPlayer &&
              isSignupOpen &&
              !isSignedUp &&
              !isFull && (
                <Button
                  size="sm"
                  loading={signUpMutation.isPending}
                  onClick={() => signUpMutation.mutate()}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign up</span>
                </Button>
              )}

            <ThemeToggle />

            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                const ok = await copyTextToClipboard(
                  getSessionShareUrl(session.club_slug, session.uuid)
                );
                notify(ok ? "Session link copied" : "Could not copy link", ok ? "success" : "error");
              }}
              aria-label="Copy session link"
              title="Copy session link"
            >
              <Link2 className="h-4 w-4" />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => refetch()}
              aria-label="Refresh board"
              title="Refresh board"
            >
              <RefreshCw
                className={cn(
                  "h-4 w-4",
                  isFetching && "animate-spin text-brand-600 dark:text-brand-400"
                )}
              />
            </Button>

            <Link to={`/s/${session.uuid}/summary`}>
              <Button variant="secondary" size="sm">
                <Trophy className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Summary</span>
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6">
        {sessionStatus === "upcoming" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-sky-50/80 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 px-4 py-3 text-sm text-sky-900 dark:text-sky-100">
            <div className="space-y-0.5">
              <p className="font-medium">
                Scheduled session · {session.date}
                {formattedStartTime ? ` · ${formattedStartTime}` : ""}
                {session.court_count != null
                  ? ` · ${session.court_count} ${session.court_count === 1 ? "court" : "courts"}`
                  : ""}
                {formattedPrice ? ` · ${formattedPrice}` : ""}
              </p>
              <p className="text-xs text-sky-800/80 dark:text-sky-200/80">
                {playerCount}
                {session.max_players ? ` / ${session.max_players}` : ""} sign-ups for this session.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!user && (
                <Link to={`/login?next=${encodeURIComponent(`/s/${session.uuid}`)}`}>
                  <Button size="sm">
                    <LogIn className="h-3.5 w-3.5" />
                    {signupsEnabled && isSignupOpen ? "Sign in to join" : "Sign in"}
                  </Button>
                </Link>
              )}
              {signupsEnabled && isClubMember && hasLinkedPlayer && (
                <>
                  {isSignedUp ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!isSignupOpen || viewerPaid}
                      loading={cancelSignUpMutation.isPending}
                      onClick={() => cancelSignUpMutation.mutate()}
                      title={
                        viewerPaid
                          ? "You've already paid for this session. Ask a club admin to make changes."
                          : undefined
                      }
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                      Cancel sign-up
                    </Button>
                  ) : isSignupOpen && !isFull ? (
                    <Button
                      size="sm"
                      loading={signUpMutation.isPending}
                      onClick={() => signUpMutation.mutate()}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Sign up
                    </Button>
                  ) : null}
                </>
              )}
              {isAdmin && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={startLiveMutation.isPending}
                  onClick={() => startLiveMutation.mutate(session.club_slug)}
                >
                  <Play className="h-3.5 w-3.5" />
                  Start live
                </Button>
              )}
            </div>
          </div>
        )}

        {session.viewer_payment && (
          <SessionPaymentBanner
            payment={session.viewer_payment}
            webhookConnected={Boolean(session.monzo_webhook_connected)}
            onRefresh={() => refetch()}
            refreshing={isFetching}
          />
        )}

        {sessionStatus === "past" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 px-4 py-3 text-sm text-slate-700 dark:text-slate-200">
            <span>This session has ended.</span>
            <Link to={`/s/${session.uuid}/summary`}>
              <Button size="sm">
                <Trophy className="h-3.5 w-3.5" />
                View final leaderboard
              </Button>
            </Link>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Primary Column: Courts + Upcoming Queue + History */}
          <div className={cn("space-y-6", isAdmin ? "lg:col-span-8" : "lg:col-span-12")}>
            {/* Courts + Queue (always visible on desktop, active on 'courts' tab on mobile) */}
            <div className={cn("space-y-6", !showCourtsSection && "hidden lg:block")}>
              {/* Courts Section */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Courts
                    </h2>
                    <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                      {state.courts.filter((c) => c.active).length} active
                    </span>
                  </div>

                  {isAdmin && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={addCourtMutation.isPending}
                      onClick={() => addCourtMutation.mutate()}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add court
                    </Button>
                  )}
                </div>

                {state.courts.length === 0 ? (
                  <div className="rounded-2xl bg-white dark:bg-surface border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-3">
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      No courts opened yet.
                    </p>
                    {isAdmin && (
                      <Button size="sm" onClick={() => addCourtMutation.mutate()}>
                        <Plus className="h-4 w-4" />
                        Open Court 1
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {state.courts.map((court) => (
                      <CourtCard
                        key={court.id}
                        court={court}
                        isAdmin={isAdmin}
                        canStartNext={hasQueue0}
                        starting={
                          startMatchMutation.isPending &&
                          startMatchMutation.variables === court.id
                        }
                        disabling={
                          disableCourtMutation.isPending &&
                          disableCourtMutation.variables === court.id
                        }
                        onStartNext={(id) => startMatchMutation.mutate(id)}
                        onFinish={(c) => setScoringCourt(c)}
                        onDisable={(id) => disableCourtMutation.mutate(id)}
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Upcoming Queue Section */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Upcoming queue
                  </h2>
                  <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                    {state.waiting_players.length} waiting
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                  {visibleSlots.map((slot) => {
                    const upcoming = upcomingBySlot.get(slot);
                    const hasNextSlot = upcomingBySlot.has(slot + 1);

                    return (
                      <div
                        key={slot}
                        className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-4 flex flex-col justify-between gap-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                            Up Next {slot + 1}
                          </span>
                          {upcoming && isAdmin && (
                            <span className="text-xs font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                              Score {upcoming.value}
                            </span>
                          )}
                        </div>

                        {upcoming ? (
                          <>
                            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-100 dark:border-slate-800 p-3">
                              <div className="space-y-1.5 min-w-0">
                                {upcoming.team1.map((p) => (
                                  <PlayerChip
                                    key={p.id}
                                    name={p.name}
                                    gender={p.gender}
                                    mu={isAdmin ? p.mu : null}
                                    skillTier={p.skill_tier}
                                    compact
                                    className="w-full"
                                  />
                                ))}
                              </div>
                              <span className="text-[10px] font-semibold uppercase text-slate-400 dark:text-slate-500">
                                vs
                              </span>
                              <div className="space-y-1.5 min-w-0">
                                {upcoming.team2.map((p) => (
                                  <PlayerChip
                                    key={p.id}
                                    name={p.name}
                                    gender={p.gender}
                                    mu={isAdmin ? p.mu : null}
                                    skillTier={p.skill_tier}
                                    compact
                                    className="w-full justify-end"
                                  />
                                ))}
                              </div>
                            </div>

                            {isAdmin && (
                              <div className="flex items-center gap-2">
                                {!hasNextSlot && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="flex-1"
                                    loading={
                                      regenerateQueueMutation.isPending &&
                                      regenerateQueueMutation.variables === upcoming.id
                                    }
                                    onClick={() => regenerateQueueMutation.mutate(upcoming.id)}
                                  >
                                    <RefreshCw className="h-3.5 w-3.5" />
                                    Next ({upcoming.alternatives_remaining})
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
                                  loading={
                                    clearQueueMutation.isPending &&
                                    clearQueueMutation.variables === slot
                                  }
                                  onClick={() => clearQueueMutation.mutate(slot)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Clear
                                </Button>
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="flex flex-col items-center justify-center rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-800 py-5 px-3 text-center space-y-2.5">
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {isAdmin
                                ? state.waiting_players.length >= 4
                                  ? "Ready to match 4 waiting players"
                                  : `Need ${4 - state.waiting_players.length} more waiting`
                                : "Waiting for next matchup"}
                            </p>
                            {isAdmin && (
                              <Button
                                size="sm"
                                disabled={state.waiting_players.length < 4}
                                loading={
                                  generateQueueMutation.isPending &&
                                  generateQueueMutation.variables === slot
                                }
                                onClick={() => generateQueueMutation.mutate(slot)}
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                                Generate
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* Match History (visible on desktop or mobile 'history' tab) */}
            {(() => {
              const historyTotal = state.history_total ?? state.history.length;
              const hasOlderHistory = historyTotal > state.history.length;
              const displayedHistory =
                browseAllHistory && pagedHistory ? pagedHistory.items : state.history;
              const historyCurrentPage = pagedHistory?.page ?? historyPageNum;
              const historyTotalPages = pagedHistory?.total_pages ?? 1;
              const historyHasPrev = pagedHistory?.has_previous ?? historyCurrentPage > 1;
              const historyHasNext =
                pagedHistory?.has_next ?? historyCurrentPage < historyTotalPages;

              return (
                <section className={cn("space-y-3", !showHistorySection && "hidden lg:block")}>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Match history
                    </h2>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                        {historyTotal} played
                      </span>
                      {hasOlderHistory && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setBrowseAllHistory((prev) => !prev);
                            setHistoryPageNum(1);
                          }}
                        >
                          {browseAllHistory ? "Latest 50" : "Browse all"}
                        </Button>
                      )}
                    </div>
                  </div>

                  {displayedHistory.length === 0 ? (
                    <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/80 dark:border-slate-800 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                      Finished matches will appear here.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
                      {displayedHistory.map((item) => (
                        <div
                          key={item.id}
                          className={cn(
                            "flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-sm",
                            item.cancelled && "opacity-60"
                          )}
                        >
                          <div className="flex items-center gap-2">
                            <Badge tone="neutral">C{item.court_number}</Badge>
                            {item.cancelled && <Badge tone="amber">Cancelled</Badge>}
                          </div>

                          <div className="flex-1 flex flex-wrap items-center justify-between sm:justify-center gap-x-3 gap-y-1 text-slate-700 dark:text-slate-300">
                            <span
                              className={cn(
                                "flex flex-wrap items-center gap-1.5",
                                item.winner_team === 1 &&
                                  "font-semibold text-slate-900 dark:text-slate-100"
                              )}
                            >
                              {item.team1.map((p, idx) => (
                                <span key={p.id} className="inline-flex items-center gap-1.5">
                                  {idx > 0 && (
                                    <span className="text-slate-400 dark:text-slate-500">&amp;</span>
                                  )}
                                  <SkillTierIndicator tier={p.skill_tier} size="sm" />
                                  <span>{p.name}</span>
                                </span>
                              ))}
                            </span>

                            <span className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                              {item.team1_score} – {item.team2_score}
                            </span>

                            <span
                              className={cn(
                                "flex flex-wrap items-center gap-1.5",
                                item.winner_team === 2 &&
                                  "font-semibold text-slate-900 dark:text-slate-100"
                              )}
                            >
                              {item.team2.map((p, idx) => (
                                <span key={p.id} className="inline-flex items-center gap-1.5">
                                  {idx > 0 && (
                                    <span className="text-slate-400 dark:text-slate-500">&amp;</span>
                                  )}
                                  <SkillTierIndicator tier={p.skill_tier} size="sm" />
                                  <span>{p.name}</span>
                                </span>
                              ))}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {browseAllHistory && historyTotalPages > 1 && (
                    <nav
                      aria-label="Session match history pagination"
                      className="flex items-center justify-between gap-3 pt-1"
                    >
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Page {historyCurrentPage} of {historyTotalPages}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!historyHasPrev || historyFetching}
                          onClick={() => setHistoryPageNum((p) => Math.max(1, p - 1))}
                        >
                          <ChevronLeft className="h-4 w-4" />
                          Previous
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!historyHasNext || historyFetching}
                          onClick={() => setHistoryPageNum((p) => p + 1)}
                        >
                          Next
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    </nav>
                  )}
                </section>
              );
            })()}
          </div>

          {/* Admin Sidebar (Desktop) / Mobile Players & Tools tabs */}
          {isAdmin && (
            <aside
              className={cn(
                "lg:col-span-4 lg:sticky lg:top-20",
                mobileTab !== "players" && mobileTab !== "tools" && "hidden lg:block"
              )}
            >
              <AdminControlsPanel
                sessionUuid={uuid}
                state={state}
                activeTab={
                  mobileTab === "players"
                    ? "players"
                    : mobileTab === "tools" && adminPanelTab === "players"
                      ? "pairs"
                      : adminPanelTab
                }
                onTabChange={(next) => {
                  setAdminPanelTab(next);
                  if (next === "players") setMobileTab("players");
                  else setMobileTab("tools");
                }}
                onOpenCheckIn={() => setCheckInOpen(true)}
              />
            </aside>
          )}

          {/* Non-admin waiting / sign-ups list */}
          {!isAdmin && (
            <section
              className={cn(
                "lg:col-span-12 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 space-y-3",
                mobileTab !== "players" && "hidden lg:block"
              )}
            >
              {(() => {
                const upcomingSignups = session.signed_up_players ?? [];
                const displayPlayers =
                  sessionStatus === "upcoming"
                    ? upcomingSignups.map((p) => ({
                        key: p.player_id,
                        name: p.name,
                        gender: p.gender,
                        skillTier: p.skill_tier,
                      }))
                    : state.waiting_players.map((p) => ({
                        key: p.player_session_id,
                        name: p.name,
                        gender: p.gender,
                        skillTier: p.skill_tier,
                      }));
                return (
                  <>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {sessionStatus === "upcoming"
                        ? `Sign ups (${displayPlayers.length})`
                        : `Waiting players (${displayPlayers.length})`}
                    </h2>
                    {displayPlayers.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {sessionStatus === "upcoming"
                          ? "No sign-ups yet."
                          : "No players waiting right now."}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {displayPlayers.map((p) => (
                          <span
                            key={p.key}
                            className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-100 dark:border-slate-800 px-3 py-1.5"
                          >
                            <PlayerChip
                              name={p.name}
                              gender={p.gender}
                              skillTier={p.skillTier}
                              compact
                            />
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </section>
          )}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Live board navigation"
        className={cn(
          "lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-surface/95 backdrop-blur grid",
          isAdmin ? "grid-cols-4" : "grid-cols-3"
        )}
      >
        <button
          type="button"
          onClick={() => setMobileTab("courts")}
          className={cn(
            "flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium cursor-pointer",
            mobileTab === "courts"
              ? "text-brand-700 dark:text-brand-400"
              : "text-slate-500 dark:text-slate-400"
          )}
        >
          <LayoutGrid className="h-5 w-5" />
          Courts
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileTab("players");
            setAdminPanelTab("players");
          }}
          className={cn(
            "flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium cursor-pointer",
            mobileTab === "players"
              ? "text-brand-700 dark:text-brand-400"
              : "text-slate-500 dark:text-slate-400"
          )}
        >
          <Users className="h-5 w-5" />
          Waiting ({state.waiting_players.length})
        </button>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setMobileTab("tools");
              if (adminPanelTab === "players") setAdminPanelTab("pairs");
            }}
            className={cn(
              "flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium cursor-pointer",
              mobileTab === "tools"
                ? "text-brand-700 dark:text-brand-400"
                : "text-slate-500 dark:text-slate-400"
            )}
          >
            <Sliders className="h-5 w-5" />
            Pairs / Swap
          </button>
        )}

        <button
          type="button"
          onClick={() => setMobileTab("history")}
          className={cn(
            "flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium cursor-pointer",
            mobileTab === "history"
              ? "text-brand-700 dark:text-brand-400"
              : "text-slate-500 dark:text-slate-400"
          )}
        >
          <History className="h-5 w-5" />
          History
        </button>
      </nav>

      {/* Modals */}
      <ScoreMatchModal
        court={scoringCourt}
        submitting={finishMatchMutation.isPending}
        onClose={() => setScoringCourt(null)}
        onSubmit={(matchId, s1, s2) =>
          finishMatchMutation.mutate({ matchId, team1Score: s1, team2Score: s2 })
        }
      />

      {isAdmin && (
        <AddSessionPlayersModal
          open={checkInOpen}
          onClose={() => setCheckInOpen(false)}
          clubSlug={session.club_slug}
          sessionUuid={uuid}
          existingPlayerIds={existingSessionPlayerIds}
        />
      )}

      <SessionPaymentModal
        session={paymentModalOpen ? (session.viewer_payment ? session : paymentModalFallback) : null}
        onClose={() => setPaymentModalOpen(false)}
        onRefresh={() => refetch()}
        refreshing={isFetching}
      />
    </div>
  );
}
