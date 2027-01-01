import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  ArrowRightLeft,
  CreditCard,
  Hourglass,
  ExternalLink,
  Info,
  LayoutGrid,
  Link2,
  Lock,
  LockOpen,
  MapPin,
  Pencil,
  Play,
  Plus,
  Power,
  Trash2,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { ApiError } from "@/api/client";
import {
  cancelSessionSignup,
  createClubSession,
  deleteClubSession,
  getClubSettings,
  listClubSessions,
  removePlayerFromSession,
  signUpForSession,
  updateClubSession,
} from "@/api/tracker";
import type { SessionInfo, SessionListResult, SessionScope, SessionStatus } from "@/api/types";
import { SessionPaymentBanner } from "@/components/SessionPaymentBanner";
import { SessionPaymentModal } from "@/components/SessionPaymentModal";
import { TransferSpotModal } from "@/components/TransferSpotModal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import {
  cn,
  copyTextToClipboard,
  formatGbp,
  formatSessionDate,
  formatSessionTimeRange,
  getSessionShareUrl,
  getTodayLocalIsoDate,
} from "@/lib/utils";
import { PlayerChip } from "@/pages/live/PlayerChip";

const CUSTOM_VENUE_VALUE = "__custom__";
const SESSIONS_PAGE_SIZE = 10;
const DEFAULT_DURATION_MINUTES = 120;

function resolveStatus(session: SessionInfo): SessionStatus {
  if (session.status) return session.status;
  return session.active ? "live" : "past";
}

function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function toInputTime(raw?: string | null): string {
  if (!raw) return "";
  return raw.slice(0, 5);
}

function minutesToHoursInput(durationMinutes?: number | null): string {
  const mins = durationMinutes && durationMinutes > 0 ? durationMinutes : DEFAULT_DURATION_MINUTES;
  const hours = mins / 60;
  return Number.isInteger(hours) ? String(hours) : String(Number(hours.toFixed(2)));
}

function parseHoursToMinutes(raw: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_DURATION_MINUTES;
  return Math.max(15, Math.min(1440, Math.round(parsed * 60)));
}

export function SessionsPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { isAdminOf, getMembership } = useAuth();

  const isAdmin = isAdminOf(slug);
  const membership = getMembership(slug);
  const linkedPlayer = membership?.linked_player ?? null;

  const [filter, setFilter] = useState<SessionScope>("upcoming");
  const [page, setPage] = useState(1);
  const [expandedRosters, setExpandedRosters] = useState<Record<string, boolean>>({});

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<"upcoming" | "live">("upcoming");
  const [selectedVenue, setSelectedVenue] = useState("Main Hall");
  const [customVenue, setCustomVenue] = useState("");
  const [saveCustomVenue, setSaveCustomVenue] = useState(true);
  const [sessionDate, setSessionDate] = useState(getTodayLocalIsoDate);
  const [startTime, setStartTime] = useState("");
  const [durationHours, setDurationHours] = useState("2");
  const [maxPlayers, setMaxPlayers] = useState("");
  const [sessionPrice, setSessionPrice] = useState("");
  const [signupOpen, setSignupOpen] = useState(true);
  const [courtCount, setCourtCount] = useState("4");

  // Edit modal state
  const [editingSession, setEditingSession] = useState<SessionInfo | null>(null);
  const [editSelectedVenue, setEditSelectedVenue] = useState("Main Hall");
  const [editCustomVenue, setEditCustomVenue] = useState("");
  const [editSaveCustomVenue, setEditSaveCustomVenue] = useState(true);
  const [editDate, setEditDate] = useState(getTodayLocalIsoDate);
  const [editStartTime, setEditStartTime] = useState("");
  const [editDurationHours, setEditDurationHours] = useState("2");
  const [editCourtCount, setEditCourtCount] = useState("");
  const [editMaxPlayers, setEditMaxPlayers] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editSignupOpen, setEditSignupOpen] = useState(true);

  // Delete modal state
  const [deletingSession, setDeletingSession] = useState<SessionInfo | null>(null);

  // Payment popup modal shown immediately after signing up for a Monzo-priced session
  const [paymentModalSession, setPaymentModalSession] = useState<SessionInfo | null>(null);
  const [transferSession, setTransferSession] = useState<SessionInfo | null>(null);

  const { data: settings } = useQuery({
    queryKey: ["club", slug, "settings"],
    queryFn: () => getClubSettings(slug),
    enabled: isAdmin,
  });

  const sessionSignupsEnabled = Boolean(
    settings?.session_signups_enabled ?? membership?.club.session_signups_enabled ?? false
  );
  const paymentsEnabled = Boolean(
    sessionSignupsEnabled &&
      (settings?.payments_enabled ?? membership?.club.payments_enabled ?? false)
  );
  const monzoPaymentsEnabled = Boolean(
    paymentsEnabled &&
      (settings?.monzo_payments_enabled ?? membership?.club.monzo_payments_enabled ?? false)
  );

  const effectiveFilter: SessionScope = sessionSignupsEnabled
    ? filter
    : filter === "past"
      ? "past"
      : "all";

  const {
    data: sessionsPage,
    isLoading,
    isFetching: sessionsFetching,
    refetch: refetchSessions,
  } = useQuery({
    queryKey: ["club", slug, "sessions", effectiveFilter, page, SESSIONS_PAGE_SIZE],
    queryFn: () =>
      listClubSessions(slug, effectiveFilter, { page, pageSize: SESSIONS_PAGE_SIZE }),
    refetchInterval: (query) => {
      const list = query.state.data?.items ?? [];
      return list.some((s) => s.viewer_payment?.status === "pending") ? 5_000 : false;
    },
    refetchIntervalInBackground: false,
  });

  const sessions = sessionsPage?.items ?? [];
  const totalSessions = sessionsPage?.total ?? sessions.length;
  const totalPages = sessionsPage?.total_pages ?? 1;
  const currentPage = sessionsPage?.page ?? page;
  const hasPrevious = sessionsPage?.has_previous ?? currentPage > 1;
  const hasNext = sessionsPage?.has_next ?? currentPage < totalPages;

  const savedVenues =
    settings === undefined
      ? ["Main Hall"]
      : (settings.venues ?? []).filter((v) => v.trim().length > 0);
  const maxCourts = settings?.max_courts ?? membership?.club.max_courts ?? 4;

  const toggleRosterExpanded = (sessionUuid: string) => {
    setExpandedRosters((prev) => ({ ...prev, [sessionUuid]: !prev[sessionUuid] }));
  };

  const invalidateSessions = (sessionUuid?: string) => {
    queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
    if (sessionUuid) {
      queryClient.invalidateQueries({ queryKey: ["session", sessionUuid, "state"] });
    }
  };

  const replaceSessionInCache = (updated: SessionInfo) => {
    queryClient.setQueriesData<SessionListResult>(
      { queryKey: ["club", slug, "sessions"] },
      (existing) =>
        existing
          ? {
              ...existing,
              items: existing.items.map((item) => (item.uuid === updated.uuid ? updated : item)),
            }
          : existing
    );
  };

  const createMutation = useMutation({
    mutationFn: () => {
      const isCustom = selectedVenue === CUSTOM_VENUE_VALUE;
      const resolvedVenue = (isCustom ? customVenue : selectedVenue).trim() || "Main Hall";
      const parsedMax = sessionSignupsEnabled && maxPlayers.trim() ? Number(maxPlayers) : null;
      const parsedCourts = courtCount.trim() ? Number(courtCount) : null;
      const trimmedPrice = sessionPrice.trim();
      const resolvedActive = sessionSignupsEnabled ? createMode === "live" : true;
      return createClubSession(slug, {
        venue: resolvedVenue,
        session_date: sessionDate,
        start_time: startTime.trim() ? `${startTime.trim()}:00` : null,
        duration_minutes: parseHoursToMinutes(durationHours),
        court_count: parsedCourts,
        active: resolvedActive,
        signup_open: sessionSignupsEnabled ? signupOpen : false,
        max_players: parsedMax,
        ...(paymentsEnabled
          ? trimmedPrice
            ? { price: trimmedPrice }
            : monzoPaymentsEnabled
              ? { price: "0.00" }
              : {}
          : {}),
        initial_courts: Math.min(parsedCourts ?? 0, maxCourts),
        save_venue: isCustom && saveCustomVenue,
      });
    },
    onSuccess: (created) => {
      invalidateSessions(created.uuid);
      if (selectedVenue === CUSTOM_VENUE_VALUE && saveCustomVenue) {
        queryClient.invalidateQueries({ queryKey: ["club", slug, "settings"] });
      }
      setCreateOpen(false);
      if (created.active) {
        notify("Session started");
        navigate(`/s/${created.uuid}`);
      } else {
        setFilter("upcoming");
        setPage(1);
        notify("Upcoming session scheduled");
      }
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not create session", "error");
    },
  });

  const editMutation = useMutation({
    mutationFn: () => {
      if (!editingSession) throw new Error("No session selected");
      const isCustom = editSelectedVenue === CUSTOM_VENUE_VALUE;
      const resolvedVenue = (isCustom ? editCustomVenue : editSelectedVenue).trim() || "Main Hall";
      const trimmedTime = editStartTime.trim();
      const trimmedCourts = editCourtCount.trim();
      const trimmedMax = editMaxPlayers.trim();
      const trimmedPrice = editPrice.trim();
      const showPriceInEdit = paymentsEnabled || editingSession.price != null;
      return updateClubSession(slug, editingSession.uuid, {
        venue: resolvedVenue,
        session_date: editDate,
        start_time: trimmedTime ? `${trimmedTime}:00` : undefined,
        clear_start_time: !trimmedTime,
        duration_minutes: parseHoursToMinutes(editDurationHours),
        court_count: trimmedCourts ? Number(trimmedCourts) : undefined,
        clear_court_count: !trimmedCourts,
        ...(sessionSignupsEnabled
          ? {
              max_players: trimmedMax ? Number(trimmedMax) : undefined,
              clear_max_players: !trimmedMax,
              signup_open: editSignupOpen,
            }
          : {}),
        ...(showPriceInEdit
          ? {
              price: trimmedPrice ? trimmedPrice : undefined,
              clear_price: !trimmedPrice,
            }
          : {}),
        save_venue: isCustom && editSaveCustomVenue,
      });
    },
    onSuccess: (updated) => {
      invalidateSessions(updated.uuid);
      queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
      if (editSelectedVenue === CUSTOM_VENUE_VALUE && editSaveCustomVenue) {
        queryClient.invalidateQueries({ queryKey: ["club", slug, "settings"] });
      }
      setEditingSession(null);
      notify("Session updated");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update session", "error");
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: (session: SessionInfo) =>
      updateClubSession(slug, session.uuid, { active: !session.active }),
    onSuccess: (updated, previous) => {
      invalidateSessions(updated.uuid);
      const prevStatus = resolveStatus(previous);
      if (updated.active) {
        notify(prevStatus === "upcoming" ? "Session started live" : "Session reopened");
      } else {
        notify("Session ended");
      }
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update session", "error");
    },
  });

  const toggleSignupOpenMutation = useMutation({
    mutationFn: (session: SessionInfo) =>
      updateClubSession(slug, session.uuid, { signup_open: !(session.signup_open ?? true) }),
    onSuccess: (updated) => {
      invalidateSessions(updated.uuid);
      notify(updated.signup_open ? "Sign-ups opened" : "Sign-ups closed");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update sign-up status", "error");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (sessionUuid: string) => deleteClubSession(slug, sessionUuid),
    onSuccess: () => {
      invalidateSessions();
      queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
      setDeletingSession(null);
      notify("Session deleted");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not delete session", "error");
    },
  });

  const signUpMutation = useMutation({
    mutationFn: (sessionUuid: string) => signUpForSession(sessionUuid),
    onSuccess: (updated) => {
      replaceSessionInCache(updated);
      invalidateSessions(updated.uuid);
      queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
      if (updated.viewer_payment?.status === "pending") {
        setPaymentModalSession(updated);
      } else if (updated.viewer_waitlist_position != null) {
        notify(`Session is full — you're #${updated.viewer_waitlist_position} in the queue.`);
      } else {
        notify("Signed up! You're on the sign-ups list.");
      }
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not sign up", "error");
    },
  });

  const cancelSignUpMutation = useMutation({
    mutationFn: (sessionUuid: string) => cancelSessionSignup(sessionUuid),
    onSuccess: (updated) => {
      const wasQueued =
        sessions.find((s) => s.uuid === updated.uuid)?.viewer_waitlist_position != null;
      replaceSessionInCache(updated);
      invalidateSessions(updated.uuid);
      queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
      notify(wasQueued ? "Left the queue" : "Sign-up cancelled");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not cancel sign-up", "error");
    },
  });

  const removePlayerMutation = useMutation({
    mutationFn: ({
      sessionUuid,
      playerId,
    }: {
      sessionUuid: string;
      playerId: number;
      playerName: string;
    }) => removePlayerFromSession(sessionUuid, playerId),
    onSuccess: (_, vars) => {
      invalidateSessions(vars.sessionUuid);
      queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
      notify(`Removed ${vars.playerName} from sign-ups`);
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not remove player", "error");
    },
  });

  const editVenueOptions = editingSession
    ? savedVenues.some((v) => v.toLowerCase() === editingSession.venue.trim().toLowerCase())
      ? savedVenues
      : [editingSession.venue, ...savedVenues]
    : savedVenues;

  function openCreateModal(mode: "upcoming" | "live") {
    setCreateMode(mode);
    if (savedVenues.length > 0) {
      setSelectedVenue(savedVenues[0]);
      setCustomVenue("");
    } else {
      setSelectedVenue(CUSTOM_VENUE_VALUE);
      setCustomVenue("Main Hall");
    }
    setSaveCustomVenue(true);
    setSessionDate(getTodayLocalIsoDate());
    setStartTime(mode === "upcoming" ? "19:00" : "");
    setDurationHours("2");
    setMaxPlayers("");
    setSessionPrice(settings?.default_session_price ?? "");
    setSignupOpen(true);
    setCourtCount(String(Math.min(4, maxCourts)));
    setCreateOpen(true);
  }

  function openEditModal(session: SessionInfo) {
    const matchedVenue = savedVenues.find(
      (v) => v.toLowerCase() === session.venue.trim().toLowerCase()
    );
    setEditingSession(session);
    setEditSelectedVenue(matchedVenue ?? session.venue);
    setEditCustomVenue("");
    setEditSaveCustomVenue(true);
    setEditDate(session.date);
    setEditStartTime(toInputTime(session.start_time));
    setEditDurationHours(minutesToHoursInput(session.duration_minutes));
    setEditCourtCount(session.court_count != null ? String(session.court_count) : "");
    setEditMaxPlayers(session.max_players ? String(session.max_players) : "");
    setEditPrice(session.price ?? "");
    setEditSignupOpen(session.signup_open ?? true);
  }

  function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    if (selectedVenue === CUSTOM_VENUE_VALUE && !customVenue.trim()) {
      notify("Please enter a location name", "error");
      return;
    }
    createMutation.mutate();
  }

  function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (editSelectedVenue === CUSTOM_VENUE_VALUE && !editCustomVenue.trim()) {
      notify("Please enter a location name", "error");
      return;
    }
    editMutation.mutate();
  }

  function renderSignupControls(session: SessionInfo, size: "sm" | "md" | "lg" = "sm") {
    const status = resolveStatus(session);
    if (status === "past") return null;
    if (!sessionSignupsEnabled && !session.session_signups_enabled) return null;

    const isOpen = session.signup_open ?? true;
    const isSignedUp = Boolean(session.is_signed_up);
    const count = session.player_count ?? session.signed_up_players?.length ?? 0;
    const isFull = session.max_players != null && count >= session.max_players;
    const queuePosition = session.viewer_waitlist_position ?? null;
    const signingUp = signUpMutation.isPending && signUpMutation.variables === session.uuid;
    const cancelling =
      cancelSignUpMutation.isPending && cancelSignUpMutation.variables === session.uuid;

    if (!linkedPlayer) {
      return null;
    }

    if (isSignedUp) {
      const viewerPaid = session.viewer_payment?.status === "paid";
      return (
        <>
        <Button
          variant="secondary"
          size={size}
          onClick={() => setTransferSession(session)}
          title="Hand your spot to another club member"
        >
          <ArrowRightLeft className="h-3.5 w-3.5" />
          Transfer spot
        </Button>
        <Button
          variant="secondary"
          size={size}
          disabled={!isOpen || viewerPaid}
          loading={cancelling}
          onClick={() => cancelSignUpMutation.mutate(session.uuid)}
          title={
            viewerPaid
              ? "You've already paid for this session. Ask a club admin to make changes."
              : isOpen
                ? "Cancel your sign-up and remove yourself from this session's sign-ups"
                : "Sign-ups are closed. Ask a club admin to make changes."
          }
        >
          <UserMinus className="h-3.5 w-3.5" />
          Cancel sign-up
        </Button>
        </>
      );
    }

    if (queuePosition != null) {
      return (
        <Button
          variant="secondary"
          size={size}
          loading={cancelling}
          onClick={() => cancelSignUpMutation.mutate(session.uuid)}
          title="Leave the queue"
        >
          <Hourglass className="h-3.5 w-3.5" />
          In queue #{queuePosition} · Leave
        </Button>
      );
    }

    if (!isOpen) {
      return (
        <Button variant="secondary" size={size} disabled>
          <Lock className="h-3.5 w-3.5" />
          Sign-ups closed
        </Button>
      );
    }

    if (isFull) {
      return (
        <Button
          variant="secondary"
          size={size}
          loading={signingUp}
          onClick={() => signUpMutation.mutate(session.uuid)}
          title="The session is full. Join the queue and you'll get a spot if one opens up."
        >
          <Hourglass className="h-3.5 w-3.5" />
          Join queue
          {(session.waitlist_count ?? 0) > 0 ? ` (${session.waitlist_count} waiting)` : ""}
        </Button>
      );
    }

    return (
      <Button size={size} loading={signingUp} onClick={() => signUpMutation.mutate(session.uuid)}>
        <UserPlus className="h-3.5 w-3.5" />
        Sign up
      </Button>
    );
  }

  function renderQueueList(session: SessionInfo) {
    const queue = session.waitlist ?? [];
    if (queue.length === 0) return null;
    return (
      <div className="border-t border-slate-200/80 dark:border-slate-800">
        <p className="bg-amber-50/60 dark:bg-amber-500/10 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
          Queue · {queue.length} waiting
        </p>
        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {queue.map((q) => {
            const isSelf = linkedPlayer?.id === q.player_id;
            return (
              <div
                key={q.player_id}
                className={cn(
                  "flex items-center gap-2.5 px-3.5 py-2 text-sm",
                  isSelf && "bg-brand-50/50 dark:bg-brand-500/10"
                )}
              >
                <span className="w-5 text-right text-xs text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                  {q.position}.
                </span>
                <PlayerChip name={q.name} gender={q.gender} skillTier={q.skill_tier} compact />
                {isSelf && <Badge tone="brand">You</Badge>}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function renderRosterChips(session: SessionInfo, options?: { showFullBadge?: boolean }) {
    const status = resolveStatus(session);
    if (status === "past") return null;
    if (!sessionSignupsEnabled && !session.session_signups_enabled) return null;

    const showFullBadge = options?.showFullBadge ?? true;
    const players = session.signed_up_players ?? [];
    const count = session.player_count ?? players.length;
    const max = session.max_players ?? null;
    const waitlistCount = session.waitlist_count ?? session.waitlist?.length ?? 0;
    const isFull = max != null && count >= max;
    const totalForBar =
      max != null && max > 0 ? Math.max(max, count) + waitlistCount : 0;
    const signedPercent =
      totalForBar > 0 ? Math.min(100, Math.round((count / totalForBar) * 1000) / 10) : 0;
    const waitlistPercent =
      totalForBar > 0 && waitlistCount > 0
        ? Math.min(100 - signedPercent, Math.round((waitlistCount / totalForBar) * 1000) / 10)
        : 0;
    const isExpanded = Boolean(expandedRosters[session.uuid]);
    const showAdminPaymentStatus =
      isAdmin && Boolean(session.payments_enabled || (session.monzo_payments_enabled && Number(session.price ?? 0) > 0));
    const paidCount =
      session.paid_count ?? players.filter((p) => Boolean(p.paid)).length;

    return (
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 overflow-hidden">
        <button
          type="button"
          onClick={() => toggleRosterExpanded(session.uuid)}
          aria-expanded={isExpanded}
          aria-label={`Toggle sign-ups (${max != null ? `${count}/${max}` : `${count}`}${waitlistCount > 0 ? `, ${waitlistCount} on waitlist` : ""})`}
          className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Users className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {max != null ? `${count} / ${max} signed up` : formatCount(count, "sign-up")}
              </span>
              {showFullBadge && isFull && <Badge tone="rose">Full</Badge>}
              {waitlistCount > 0 && (
                <Badge tone="amber">
                  <Hourglass className="h-3 w-3" />
                  {waitlistCount} on waitlist
                </Badge>
              )}
              {showAdminPaymentStatus && count > 0 && (
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  · {paidCount}/{count} paid
                </span>
              )}
            </div>

            <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-brand-300 shrink-0">
              {isExpanded ? "Hide list" : "View list"}
              {isExpanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </span>
          </div>

          {max != null && max > 0 && (
            <div
              className="flex h-2 w-full gap-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={max}
              aria-valuenow={count}
              aria-label={`${count} of ${max} spots filled${waitlistCount > 0 ? `, ${waitlistCount} on waitlist` : ""}`}
            >
              {signedPercent > 0 && (
                <div
                  className={cn(
                    "h-full transition-all",
                    waitlistPercent > 0 ? "rounded-l-full" : "rounded-full",
                    isFull ? "bg-rose-500 dark:bg-rose-400" : "bg-brand-600 dark:bg-brand-400"
                  )}
                  style={{ width: `${signedPercent}%` }}
                />
              )}
              {waitlistPercent > 0 && (
                <div
                  className="h-full rounded-r-full bg-amber-500 dark:bg-amber-400 transition-all"
                  style={{ width: `${waitlistPercent}%` }}
                />
              )}
            </div>
          )}
        </button>

        {isExpanded && (
          <div className="border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface">
            {players.length === 0 ? (
              <p className="px-4 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                No sign-ups yet.
              </p>
            ) : (
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {players.map((player, idx) => {
                  const isSelf = linkedPlayer?.id === player.player_id;
                  return (
                    <div
                      key={player.player_id}
                      className={cn(
                        "flex items-center justify-between gap-2 px-3.5 py-2 text-sm",
                        isSelf && "bg-brand-50/50 dark:bg-brand-500/10"
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-5 text-right text-xs text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                          {idx + 1}.
                        </span>
                        <PlayerChip
                          name={player.name}
                          gender={player.gender}
                          skillTier={player.skill_tier}
                          compact
                        />
                        {isSelf && <Badge tone="brand">You</Badge>}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {showAdminPaymentStatus &&
                          (player.paid ? (
                            <Badge tone="brand">
                              <CheckCircle2 className="h-3 w-3" />
                              {player.payment_method === "monzo" ? "Monzo" : "Paid"}
                            </Badge>
                          ) : (
                            <Badge tone="amber">Unpaid</Badge>
                          ))}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() =>
                              removePlayerMutation.mutate({
                                sessionUuid: session.uuid,
                                playerId: player.player_id,
                                playerName: player.name,
                              })
                            }
                            disabled={removePlayerMutation.isPending}
                            aria-label={`Remove ${player.name} from sign-ups`}
                            title={`Remove ${player.name} from sign-ups`}
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {renderQueueList(session)}
          </div>
        )}
      </div>
    );
  }

  function renderLiveHero(session: SessionInfo) {
    const formattedTime = formatSessionTimeRange(session.start_time, session.duration_minutes);
    const formattedPrice =
      session.price && Number(session.price) > 0 ? formatGbp(session.price) : null;
    const isSignedUp = Boolean(session.is_signed_up);
    const isOpen = session.signup_open ?? true;

    return (
      <section
        key={session.id}
        className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-xs p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">Active Session</Badge>
              {isSignedUp && (
                <Badge tone="brand">
                  <CheckCircle2 className="h-3 w-3" />
                  Signed up
                </Badge>
              )}
              {formattedPrice && (
                <Badge tone="neutral">
                  <CreditCard className="h-3 w-3" />
                  {formattedPrice}
                </Badge>
              )}
              {sessionSignupsEnabled && !isOpen && (
                <Badge tone="amber">
                  <Lock className="h-3 w-3" />
                  Sign-ups closed
                </Badge>
              )}
            </div>
            <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900 dark:text-slate-100">
              <MapPin className="h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400" />
              <span className="truncate">{session.venue}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                {formatSessionDate(session.date)}
              </span>
              {formattedTime && (
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formattedTime}
                </span>
              )}
              {session.court_count != null && (
                <span className="inline-flex items-center gap-1.5">
                  <LayoutGrid className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formatCount(session.court_count, "court")}
                </span>
              )}
              {!sessionSignupsEnabled && session.player_count !== undefined && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Users className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formatCount(session.player_count, "sign-up")}
                </span>
              )}
              {session.match_count !== undefined && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Trophy className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formatCount(session.match_count, "match", "matches")}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1">
            {isAdmin && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openEditModal(session)}
                  aria-label={`Edit ${session.venue} session`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={
                    toggleActiveMutation.isPending &&
                    toggleActiveMutation.variables?.id === session.id
                  }
                  onClick={() => toggleActiveMutation.mutate(session)}
                >
                  <Power className="h-3.5 w-3.5" />
                  End session
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                const ok = await copyTextToClipboard(
                  getSessionShareUrl(session.club_slug || slug, session.uuid)
                );
                notify(ok ? "Session link copied" : "Could not copy link", ok ? "success" : "error");
              }}
              aria-label={`Copy link for ${session.venue} session`}
              title="Copy session link"
              className="px-2 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200"
            >
              <Link2 className="h-3.5 w-3.5" />
            </Button>
            {isAdmin && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeletingSession(session)}
                aria-label={`Delete ${session.venue} session`}
                className="px-2 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        {session.viewer_payment && (
          <SessionPaymentBanner
            payment={session.viewer_payment}
            webhookConnected={Boolean(session.monzo_webhook_connected)}
            onRefresh={() => invalidateSessions(session.uuid)}
          />
        )}

        {renderRosterChips(session)}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {renderSignupControls(session, "lg")}

          <Link to={`/s/${session.uuid}`}>
            <Button
              size="lg"
              variant={
                sessionSignupsEnabled && linkedPlayer && !isSignedUp && isOpen
                  ? "secondary"
                  : "primary"
              }
            >
              <Play className="h-4 w-4" />
              Open Live Board
            </Button>
          </Link>

          <Link to={`/s/${session.uuid}/summary`}>
            <Button variant="secondary" size="lg">
              <Trophy className="h-4 w-4" />
              Summary
            </Button>
          </Link>
        </div>
      </section>
    );
  }

  function renderUpcomingCard(session: SessionInfo) {
    const formattedTime = formatSessionTimeRange(session.start_time, session.duration_minutes);
    const formattedPrice =
      session.price && Number(session.price) > 0 ? formatGbp(session.price) : null;
    const isSignedUp = Boolean(session.is_signed_up);
    const isOpen = session.signup_open ?? true;
    const count = session.player_count ?? session.signed_up_players?.length ?? 0;
    const isFull = session.max_players != null && count >= session.max_players;

    return (
      <article
        key={session.id}
        className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="sky">Upcoming</Badge>
              {isSignedUp && (
                <Badge tone="brand">
                  <CheckCircle2 className="h-3 w-3" />
                  Signed up
                </Badge>
              )}
              {formattedPrice && (
                <Badge tone="neutral">
                  <CreditCard className="h-3 w-3" />
                  {formattedPrice}
                </Badge>
              )}
              {!isOpen ? (
                <Badge tone="amber">
                  <Lock className="h-3 w-3" />
                  Sign-ups closed
                </Badge>
              ) : isFull ? (
                <Badge tone="rose">Full</Badge>
              ) : (
                <Badge tone="neutral">Sign-ups open</Badge>
              )}
            </div>

            <h3 className="flex items-center gap-1.5 text-lg font-semibold text-slate-900 dark:text-slate-100">
              <MapPin className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
              <span className="truncate">{session.venue}</span>
            </h3>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                {formatSessionDate(session.date)}
              </span>
              {formattedTime && (
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formattedTime}
                </span>
              )}
              {session.court_count != null && (
                <span className="inline-flex items-center gap-1.5">
                  <LayoutGrid className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formatCount(session.court_count, "court")}
                </span>
              )}
              {!sessionSignupsEnabled && !session.session_signups_enabled && (
                <span className="inline-flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {count}
                  {session.max_players ? ` / ${session.max_players}` : ""} signed up
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {renderSignupControls(session, "sm")}

            {isAdmin && (
              <Button
                variant={linkedPlayer && !isSignedUp ? "secondary" : "primary"}
                size="sm"
                loading={
                  toggleActiveMutation.isPending &&
                  toggleActiveMutation.variables?.id === session.id
                }
                onClick={() => toggleActiveMutation.mutate(session)}
              >
                <Play className="h-3.5 w-3.5" />
                Start live
              </Button>
            )}
          </div>
        </div>

        {session.viewer_payment && (
          <SessionPaymentBanner
            payment={session.viewer_payment}
            webhookConnected={Boolean(session.monzo_webhook_connected)}
            onRefresh={() => invalidateSessions(session.uuid)}
          />
        )}

        {renderRosterChips(session, { showFullBadge: false })}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/s/${session.uuid}`}>
              <Button variant="ghost" size="sm">
                <ExternalLink className="h-3.5 w-3.5" />
                Board
              </Button>
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isAdmin && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={
                    toggleSignupOpenMutation.isPending &&
                    toggleSignupOpenMutation.variables?.id === session.id
                  }
                  onClick={() => toggleSignupOpenMutation.mutate(session)}
                >
                  {isOpen ? (
                    <>
                      <Lock className="h-3.5 w-3.5" />
                      Close sign-ups
                    </>
                  ) : (
                    <>
                      <LockOpen className="h-3.5 w-3.5" />
                      Open sign-ups
                    </>
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openEditModal(session)}
                  aria-label={`Edit ${session.venue} (${session.date})`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                const ok = await copyTextToClipboard(
                  getSessionShareUrl(session.club_slug || slug, session.uuid)
                );
                notify(ok ? "Session link copied" : "Could not copy link", ok ? "success" : "error");
              }}
              aria-label={`Copy link for ${session.venue} (${session.date})`}
              title="Copy session link"
              className="px-2 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200"
            >
              <Link2 className="h-3.5 w-3.5" />
            </Button>
            {isAdmin && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeletingSession(session)}
                aria-label={`Delete ${session.venue} (${session.date})`}
                className="px-2 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      </article>
    );
  }

  function renderPastRow(session: SessionInfo) {
    const formattedTime = formatSessionTimeRange(session.start_time, session.duration_minutes);
    const formattedPrice =
      session.price && Number(session.price) > 0 ? formatGbp(session.price) : null;
    const viewerPayment = session.viewer_payment;

    return (
      <div
        key={session.id}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
      >
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100 min-w-0">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
              <span className="truncate">{session.venue}</span>
            </span>
            {filter === "all" && <Badge tone="neutral">Past</Badge>}
            {session.is_signed_up && <Badge tone="brand">Attended</Badge>}
            {viewerPayment?.status === "paid" && (
              <Badge tone="brand">
                <CheckCircle2 className="h-3 w-3" />
                Paid
              </Badge>
            )}
            {viewerPayment?.status === "pending" && (
              <Badge tone="amber">
                <Clock className="h-3 w-3" />
                Requires payment
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>{formatSessionDate(session.date)}</span>
            {formattedTime && <span>{formattedTime}</span>}
            {session.court_count != null && <span>{formatCount(session.court_count, "court")}</span>}
            {formattedPrice && <span>{formattedPrice}</span>}
            {session.player_count !== undefined && (
              <span>{formatCount(session.player_count, "sign-up")}</span>
            )}
            {session.match_count !== undefined && (
              <span>{formatCount(session.match_count, "match", "matches")}</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {viewerPayment?.status === "pending" && viewerPayment.monzo_me_url && (
            <a
              href={viewerPayment.monzo_me_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xl bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors"
            >
              Pay {formatGbp(viewerPayment.amount) ?? `£${viewerPayment.amount}`}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          <Link to={`/s/${session.uuid}/summary`}>
            <Button variant="secondary" size="sm">
              <Trophy className="h-3.5 w-3.5" />
              Summary
            </Button>
          </Link>
          <Link to={`/s/${session.uuid}`}>
            <Button variant="ghost" size="sm">
              <ExternalLink className="h-3.5 w-3.5" />
              Board
            </Button>
          </Link>
          {isAdmin && (
            <>
              <Button
                variant="ghost"
                size="sm"
                loading={
                  toggleActiveMutation.isPending && toggleActiveMutation.variables?.id === session.id
                }
                onClick={() => toggleActiveMutation.mutate(session)}
              >
                Reopen
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => openEditModal(session)}
                aria-label={`Edit ${session.venue} (${session.date})`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              const ok = await copyTextToClipboard(
                getSessionShareUrl(session.club_slug || slug, session.uuid)
              );
              notify(ok ? "Session link copied" : "Could not copy link", ok ? "success" : "error");
            }}
            aria-label={`Copy link for ${session.venue} (${session.date})`}
            title="Copy session link"
            className="px-2 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200"
          >
            <Link2 className="h-3.5 w-3.5" />
          </Button>
          {isAdmin && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDeletingSession(session)}
              aria-label={`Delete ${session.venue} (${session.date})`}
              className="px-2 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
    );
  }

  const liveSessions = sessions.filter((s) => resolveStatus(s) === "live");
  const upcomingSessions = sessions.filter((s) => resolveStatus(s) === "upcoming");
  const pastSessions = sessions.filter((s) => resolveStatus(s) === "past");

  const visibleTabs: { id: SessionScope; label: string }[] = sessionSignupsEnabled
    ? [
        { id: "upcoming", label: "Upcoming" },
        { id: "past", label: "Past" },
        { id: "all", label: "All" },
      ]
    : [
        { id: "all", label: "All" },
        { id: "past", label: "Past" },
      ];

  const handleFilterChange = (nextFilter: SessionScope) => {
    setFilter(nextFilter);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Sessions</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {sessionSignupsEnabled
              ? isAdmin
                ? "Schedule club nights, manage sign-ups, and run live courts."
                : "Sign up for upcoming sessions, follow live courts, and check past results."
              : isAdmin
                ? "Start a live court board or review past sessions."
                : "Follow live courts and check past session results."}
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            {sessionSignupsEnabled && (
              <Button variant="secondary" onClick={() => openCreateModal("upcoming")}>
                <CalendarPlus className="h-4 w-4" />
                Schedule session
              </Button>
            )}
            <Button onClick={() => openCreateModal("live")}>
              <Plus className="h-4 w-4" />
              Start session
            </Button>
          </div>
        )}
      </div>

      {/* Unlinked Player Info Banner (only relevant when sign-ups are enabled) */}
      {sessionSignupsEnabled && !linkedPlayer && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-sky-50/80 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 px-4 py-3 text-sm text-sky-900 dark:text-sky-200">
          <div className="flex items-start gap-2.5">
            <Info className="h-4 w-4 mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
            <p>
              {isAdmin
                ? "Link your account to a player profile in Members if you want to sign yourself up for sessions."
                : "Your account is not linked to a player profile yet. Ask a club admin to link your account so you can sign up for sessions."}
            </p>
          </div>
          {isAdmin && (
            <Link to={`/c/${slug}/members`} className="shrink-0">
              <Button size="sm" variant="secondary">
                Link profile
              </Button>
            </Link>
          )}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter sessions"
          className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/90 p-1"
        >
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={effectiveFilter === tab.id}
              onClick={() => handleFilterChange(tab.id)}
              className={cn(
                "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all cursor-pointer",
                effectiveFilter === tab.id
                  ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {!isLoading && (
          <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
            {totalSessions} {totalSessions === 1 ? "session" : "sessions"}
          </span>
        )}
      </div>

      {/* Main Content Area */}
      {isLoading ? (
        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 animate-pulse space-y-3">
          <div className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-6 w-56 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-10 w-40 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
        </div>
      ) : effectiveFilter === "upcoming" ? (
        <div className="space-y-6">
          {liveSessions.map((session) => renderLiveHero(session))}

          {upcomingSessions.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Scheduled upcoming sessions
                </h2>
                <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                  {upcomingSessions.length} on this page
                </span>
              </div>
              <div className="space-y-4">
                {upcomingSessions.map((session) => renderUpcomingCard(session))}
              </div>
            </section>
          )}

          {liveSessions.length === 0 && upcomingSessions.length === 0 && (
            <section className="rounded-2xl bg-white dark:bg-surface border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
                <Calendar className="h-6 w-6" />
              </div>
              <div className="space-y-1 max-w-sm mx-auto">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {isAdmin ? "No active session right now" : "No upcoming sessions yet"}
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {isAdmin
                    ? "Schedule an upcoming session so members can sign up ahead of time, or start a live session now."
                    : "When a club admin schedules a session, it will appear here so you can sign up."}
                </p>
              </div>
              {isAdmin && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button variant="secondary" onClick={() => openCreateModal("upcoming")}>
                    <CalendarPlus className="h-4 w-4" />
                    Schedule upcoming session
                  </Button>
                  <Button onClick={() => openCreateModal("live")}>
                    <Plus className="h-4 w-4" />
                    Start tonight&apos;s session
                  </Button>
                </div>
              )}
            </section>
          )}
        </div>
      ) : effectiveFilter === "past" ? (
        <section className="space-y-3">
          {pastSessions.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/80 dark:border-slate-800 px-5 py-8 text-sm text-slate-500 dark:text-slate-400 text-center">
              Completed sessions will appear here with their leaderboards.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
              {pastSessions.map((session) => renderPastRow(session))}
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-6">
          {sessions.length === 0 ? (
            <section className="rounded-2xl bg-white dark:bg-surface border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
                <Calendar className="h-6 w-6" />
              </div>
              <div className="space-y-1 max-w-sm mx-auto">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {isAdmin ? "No active session right now" : "No sessions yet"}
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {isAdmin
                    ? "Start a live session to open courts and generate balanced matchups."
                    : "Sessions started by your club admins will appear here."}
                </p>
              </div>
              {isAdmin && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button onClick={() => openCreateModal("live")}>
                    <Plus className="h-4 w-4" />
                    Start tonight&apos;s session
                  </Button>
                </div>
              )}
            </section>
          ) : (
            <>
              {liveSessions.map((session) => renderLiveHero(session))}
              {upcomingSessions.length > 0 && (
                <section className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                    Upcoming sessions
                  </h2>
                  <div className="space-y-4">
                    {upcomingSessions.map((session) => renderUpcomingCard(session))}
                  </div>
                </section>
              )}
              {pastSessions.length > 0 && (
                <section className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                    Past sessions
                  </h2>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
                    {pastSessions.map((session) => renderPastRow(session))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* Pagination Bar */}
      {!isLoading && totalPages > 1 && (
        <nav
          aria-label="Sessions pagination"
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
              disabled={!hasPrevious || sessionsFetching}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!hasNext || sessionsFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </nav>
      )}

      {/* Create Session Modal (Admin) */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={
          sessionSignupsEnabled && createMode === "upcoming"
            ? "Schedule upcoming session"
            : "Start live session"
        }
        description={
          sessionSignupsEnabled && createMode === "upcoming"
            ? "Create a future session so members can sign up ahead of time."
            : "Starting a new live session automatically ends any previous active session."
        }
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {sessionSignupsEnabled && (
            <div className="inline-flex w-full rounded-xl bg-slate-100 dark:bg-slate-800/90 p-1">
              <button
                type="button"
                onClick={() => setCreateMode("upcoming")}
                className={cn(
                  "flex-1 rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  createMode === "upcoming"
                    ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                    : "text-slate-600 dark:text-slate-400"
                )}
              >
                Schedule upcoming
              </button>
              <button
                type="button"
                onClick={() => setCreateMode("live")}
                className={cn(
                  "flex-1 rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  createMode === "live"
                    ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                    : "text-slate-600 dark:text-slate-400"
                )}
              >
                Start live now
              </button>
            </div>
          )}

          <div className="space-y-3">
            <Select
              label="Location"
              name="venue_select"
              value={selectedVenue}
              onChange={(e) => setSelectedVenue(e.target.value)}
            >
              {savedVenues.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
              <option value={CUSTOM_VENUE_VALUE}>+ Add new location…</option>
            </Select>

            {selectedVenue === CUSTOM_VENUE_VALUE && (
              <div className="space-y-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5">
                <Input
                  label="New location name"
                  name="custom_venue"
                  value={customVenue}
                  onChange={(e) => setCustomVenue(e.target.value)}
                  placeholder="e.g. Westway Sports Centre"
                  maxLength={100}
                  required
                  autoFocus
                />
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveCustomVenue}
                    onChange={(e) => setSaveCustomVenue(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-brand-700 dark:accent-brand-400"
                  />
                  Save to club locations for future sessions
                </label>
              </div>
            )}

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Need to edit your saved venues?{" "}
              <Link
                to={`/c/${slug}/settings`}
                className="font-medium text-brand-700 hover:underline dark:text-brand-300"
              >
                Manage locations in Club Settings
              </Link>
              .
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Session date"
              name="session_date"
              type="date"
              value={sessionDate}
              onChange={(e) => setSessionDate(e.target.value)}
              required
            />
            <Input
              label="Start time (optional)"
              name="start_time"
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Session length (hours)"
              name="duration_hours"
              type="number"
              min={0.5}
              max={24}
              step="0.5"
              value={durationHours}
              onChange={(e) => setDurationHours(e.target.value)}
              required
            />
            <Input
              label="Courts"
              name="court_count"
              type="number"
              min={1}
              max={50}
              placeholder="Optional"
              value={courtCount}
              onChange={(e) => setCourtCount(e.target.value)}
            />
          </div>

          {sessionSignupsEnabled && (
            <Input
              label="Max sign-ups (optional)"
              name="max_players"
              type="number"
              min={1}
              max={500}
              placeholder="Unlimited"
              value={maxPlayers}
              onChange={(e) => setMaxPlayers(e.target.value)}
            />
          )}

          {paymentsEnabled && (
            <Input
              label="Session price (£ GBP)"
              name="session_price"
              type="number"
              min={0}
              max={9999.99}
              step="0.01"
              placeholder={monzoPaymentsEnabled ? "0.00 (Free)" : "Optional"}
              value={sessionPrice}
              onChange={(e) => setSessionPrice(e.target.value)}
              hint={
                settings?.default_session_price
                  ? `Pre-filled from club default (${formatGbp(settings.default_session_price)}). Set to 0 for a free session.`
                  : monzoPaymentsEnabled
                    ? "Signed-up members will receive a Monzo.me link for this amount."
                    : "Optional fee shown on the session card and under Members → Payments."
              }
            />
          )}

          {sessionSignupsEnabled && (
            <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={signupOpen}
                onChange={(e) => setSignupOpen(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-600"
              />
              <span>Allow club members to sign up</span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMutation.isPending}>
              {sessionSignupsEnabled && createMode === "upcoming"
                ? "Schedule session"
                : "Start session"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Session Modal (Admin) */}
      <Modal
        open={editingSession !== null}
        onClose={() => setEditingSession(null)}
        title="Edit session"
        description="Update this session's location, schedule, or sign-up settings."
      >
        <form onSubmit={handleEditSubmit} className="space-y-4">
          <div className="space-y-3">
            <Select
              label="Location"
              name="edit_venue_select"
              value={editSelectedVenue}
              onChange={(e) => setEditSelectedVenue(e.target.value)}
            >
              {editVenueOptions.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
              <option value={CUSTOM_VENUE_VALUE}>+ Add new location…</option>
            </Select>

            {editSelectedVenue === CUSTOM_VENUE_VALUE && (
              <div className="space-y-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5">
                <Input
                  label="New location name"
                  name="edit_custom_venue"
                  value={editCustomVenue}
                  onChange={(e) => setEditCustomVenue(e.target.value)}
                  placeholder="e.g. Westway Sports Centre"
                  maxLength={100}
                  required
                  autoFocus
                />
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={editSaveCustomVenue}
                    onChange={(e) => setEditSaveCustomVenue(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-brand-700 dark:accent-brand-400"
                  />
                  Save to club locations for future sessions
                </label>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Session date"
              name="edit_session_date"
              type="date"
              value={editDate}
              onChange={(e) => setEditDate(e.target.value)}
              required
            />
            <Input
              label="Start time (optional)"
              name="edit_start_time"
              type="time"
              value={editStartTime}
              onChange={(e) => setEditStartTime(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Session length (hours)"
              name="edit_duration_hours"
              type="number"
              min={0.5}
              max={24}
              step="0.5"
              value={editDurationHours}
              onChange={(e) => setEditDurationHours(e.target.value)}
              required
            />
            <Input
              label="Courts"
              name="edit_court_count"
              type="number"
              min={1}
              max={50}
              placeholder="Optional"
              value={editCourtCount}
              onChange={(e) => setEditCourtCount(e.target.value)}
            />
          </div>

          {(sessionSignupsEnabled || paymentsEnabled || editingSession?.price != null) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {sessionSignupsEnabled && (
                <Input
                  label="Max sign-ups (optional)"
                  name="edit_max_players"
                  type="number"
                  min={1}
                  max={500}
                  placeholder="Unlimited"
                  value={editMaxPlayers}
                  onChange={(e) => setEditMaxPlayers(e.target.value)}
                />
              )}
              {(paymentsEnabled || editingSession?.price != null) && (
                <Input
                  label="Session price (£ GBP)"
                  name="edit_session_price"
                  type="number"
                  min={0}
                  max={9999.99}
                  step="0.01"
                  placeholder="Free"
                  value={editPrice}
                  onChange={(e) => setEditPrice(e.target.value)}
                />
              )}
            </div>
          )}

          {sessionSignupsEnabled && (
            <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={editSignupOpen}
                onChange={(e) => setEditSignupOpen(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-600"
              />
              <span>Allow club members to sign up</span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditingSession(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={editMutation.isPending}>
              Save changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Session Confirmation Modal (Admin) */}
      <Modal
        open={Boolean(deletingSession)}
        onClose={() => {
          if (!deleteMutation.isPending) setDeletingSession(null);
        }}
        title="Delete session"
        description="This permanently removes the session and cannot be undone."
      >
        {deletingSession && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                  {deletingSession.venue}
                </span>
                <Badge
                  tone={
                    resolveStatus(deletingSession) === "live"
                      ? "brand"
                      : resolveStatus(deletingSession) === "upcoming"
                        ? "sky"
                        : "neutral"
                  }
                >
                  {resolveStatus(deletingSession) === "live"
                    ? "Active"
                    : resolveStatus(deletingSession) === "upcoming"
                      ? "Upcoming"
                      : "Past"}
                </Badge>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {formatSessionDate(deletingSession.date)}
                {deletingSession.player_count !== undefined &&
                  ` · ${formatCount(deletingSession.player_count, "sign-up")}`}
                {deletingSession.match_count !== undefined &&
                  ` · ${formatCount(deletingSession.match_count, "match", "matches")}`}
              </p>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/80 dark:bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <p>
                All courts, matches, check-ins, and payment records for this session will be
                permanently deleted. Existing player skill ratings will not be changed.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={deleteMutation.isPending}
                onClick={() => setDeletingSession(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(deletingSession.uuid)}
              >
                <Trash2 className="h-4 w-4" />
                Delete session
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <TransferSpotModal
        key={transferSession?.uuid ?? "none"}
        session={transferSession}
        onClose={() => setTransferSession(null)}
        onTransferred={(updated, toName) => {
          replaceSessionInCache(updated);
          invalidateSessions(updated.uuid);
          queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
          notify(`Spot transferred to ${toName}`);
        }}
        onError={(message) => notify(message, "error")}
      />

      {/* Monzo Payment Popup Modal (auto-opens on sign-up when Monzo payments are enabled) */}
      <SessionPaymentModal
        session={
          paymentModalSession
            ? (sessions.find((s) => s.uuid === paymentModalSession.uuid) ?? paymentModalSession)
            : null
        }
        onClose={() => setPaymentModalSession(null)}
        onRefresh={() => refetchSessions()}
        refreshing={sessionsFetching}
      />
    </div>
  );
}
