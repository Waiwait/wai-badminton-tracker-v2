import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Info,
  LayoutGrid,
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
import type { SessionInfo, SessionScope, SessionStatus } from "@/api/types";
import { SessionPaymentBanner } from "@/components/SessionPaymentBanner";
import { SessionPaymentModal } from "@/components/SessionPaymentModal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { cn, formatGbp, formatSessionDate, getTodayLocalIsoDate } from "@/lib/utils";
import { PlayerChip } from "@/pages/live/PlayerChip";

const CUSTOM_VENUE_VALUE = "__custom__";

function resolveStatus(session: SessionInfo): SessionStatus {
  if (session.status) return session.status;
  return session.active ? "live" : "past";
}

function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatStartTime(raw?: string | null): string | null {
  if (!raw) return null;
  const parts = raw.split(":");
  if (parts.length >= 2) {
    return `${parts[0].padStart(2, "0")}:${parts[1].padStart(2, "0")}`;
  }
  return raw;
}

function toInputTime(raw?: string | null): string {
  if (!raw) return "";
  return raw.slice(0, 5);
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

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<"upcoming" | "live">("upcoming");
  const [selectedVenue, setSelectedVenue] = useState("Main Hall");
  const [customVenue, setCustomVenue] = useState("");
  const [saveCustomVenue, setSaveCustomVenue] = useState(true);
  const [sessionDate, setSessionDate] = useState(getTodayLocalIsoDate);
  const [startTime, setStartTime] = useState("");
  const [maxPlayers, setMaxPlayers] = useState("");
  const [sessionPrice, setSessionPrice] = useState("");
  const [signupOpen, setSignupOpen] = useState(true);
  const [initialCourts, setInitialCourts] = useState("4");

  // Edit modal state
  const [editingSession, setEditingSession] = useState<SessionInfo | null>(null);
  const [editSelectedVenue, setEditSelectedVenue] = useState("Main Hall");
  const [editCustomVenue, setEditCustomVenue] = useState("");
  const [editSaveCustomVenue, setEditSaveCustomVenue] = useState(true);
  const [editDate, setEditDate] = useState(getTodayLocalIsoDate);
  const [editStartTime, setEditStartTime] = useState("");
  const [editMaxPlayers, setEditMaxPlayers] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editSignupOpen, setEditSignupOpen] = useState(true);

  // Delete modal state
  const [deletingSession, setDeletingSession] = useState<SessionInfo | null>(null);

  // Payment popup modal shown immediately after signing up for a Monzo-priced session
  const [paymentModalSession, setPaymentModalSession] = useState<SessionInfo | null>(null);

  const { data: settings } = useQuery({
    queryKey: ["club", slug, "settings"],
    queryFn: () => getClubSettings(slug),
    enabled: isAdmin,
  });

  const {
    data: sessions = [],
    isLoading,
    isFetching: sessionsFetching,
    refetch: refetchSessions,
  } = useQuery({
    queryKey: ["club", slug, "sessions", filter],
    queryFn: () => listClubSessions(slug, filter),
    refetchInterval: (query) => {
      const list = query.state.data ?? [];
      return list.some((s) => s.viewer_payment?.status === "pending") ? 5_000 : false;
    },
    refetchIntervalInBackground: false,
  });

  const savedVenues =
    settings === undefined
      ? ["Main Hall"]
      : (settings.venues ?? []).filter((v) => v.trim().length > 0);
  const maxCourts = settings?.max_courts ?? membership?.club.max_courts ?? 4;
  const monzoPaymentsEnabled = Boolean(settings?.monzo_payments_enabled);

  const invalidateSessions = (sessionUuid?: string) => {
    queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
    if (sessionUuid) {
      queryClient.invalidateQueries({ queryKey: ["session", sessionUuid, "state"] });
    }
  };

  const replaceSessionInCache = (updated: SessionInfo) => {
    queryClient.setQueriesData<SessionInfo[]>(
      { queryKey: ["club", slug, "sessions"] },
      (existing) =>
        existing
          ? existing.map((item) => (item.uuid === updated.uuid ? updated : item))
          : existing
    );
  };

  const createMutation = useMutation({
    mutationFn: () => {
      const isCustom = selectedVenue === CUSTOM_VENUE_VALUE;
      const resolvedVenue = (isCustom ? customVenue : selectedVenue).trim() || "Main Hall";
      const parsedMax = maxPlayers.trim() ? Number(maxPlayers) : null;
      const trimmedPrice = sessionPrice.trim();
      return createClubSession(slug, {
        venue: resolvedVenue,
        session_date: sessionDate,
        start_time: startTime.trim() ? `${startTime.trim()}:00` : null,
        active: createMode === "live",
        signup_open: signupOpen,
        max_players: parsedMax,
        ...(monzoPaymentsEnabled ? { price: trimmedPrice ? trimmedPrice : "0.00" } : {}),
        initial_courts: Number(initialCourts) || 0,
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
      const trimmedMax = editMaxPlayers.trim();
      const trimmedPrice = editPrice.trim();
      const showPriceInEdit = monzoPaymentsEnabled || editingSession.price != null;
      return updateClubSession(slug, editingSession.uuid, {
        venue: resolvedVenue,
        session_date: editDate,
        start_time: trimmedTime ? `${trimmedTime}:00` : undefined,
        clear_start_time: !trimmedTime,
        max_players: trimmedMax ? Number(trimmedMax) : undefined,
        clear_max_players: !trimmedMax,
        ...(showPriceInEdit
          ? {
              price: trimmedPrice ? trimmedPrice : undefined,
              clear_price: !trimmedPrice,
            }
          : {}),
        signup_open: editSignupOpen,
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
      } else {
        notify("Signed up! You're on the session roster.");
      }
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not sign up", "error");
    },
  });

  const cancelSignUpMutation = useMutation({
    mutationFn: (sessionUuid: string) => cancelSessionSignup(sessionUuid),
    onSuccess: (updated) => {
      replaceSessionInCache(updated);
      invalidateSessions(updated.uuid);
      queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
      notify("Sign-up cancelled");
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
      notify(`Removed ${vars.playerName} from session roster`);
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
    setMaxPlayers("");
    setSessionPrice(settings?.default_session_price ?? "");
    setSignupOpen(true);
    setInitialCourts(String(Math.min(4, maxCourts)));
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

    const isOpen = session.signup_open ?? true;
    const isSignedUp = Boolean(session.is_signed_up);
    const count = session.player_count ?? session.signed_up_players?.length ?? 0;
    const isFull = session.max_players != null && count >= session.max_players;
    const signingUp = signUpMutation.isPending && signUpMutation.variables === session.uuid;
    const cancelling =
      cancelSignUpMutation.isPending && cancelSignUpMutation.variables === session.uuid;

    if (!linkedPlayer) {
      return null;
    }

    if (isSignedUp) {
      const viewerPaid = session.viewer_payment?.status === "paid";
      return (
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
                ? "Cancel your sign-up and remove yourself from this session roster"
                : "Sign-ups are closed. Ask a club admin to make changes."
          }
        >
          <UserMinus className="h-3.5 w-3.5" />
          Cancel sign-up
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
        <Button variant="secondary" size={size} disabled>
          Session full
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

  function renderRosterChips(session: SessionInfo) {
    const status = resolveStatus(session);
    const players = session.signed_up_players ?? [];
    const count = session.player_count ?? players.length;
    const showAdminPaymentDots =
      isAdmin && Boolean(session.monzo_payments_enabled) && Number(session.price ?? 0) > 0;

    if (status === "past") return null;

    return (
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Users className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
            Session roster ({count}
            {session.max_players ? ` / ${session.max_players}` : ""})
          </span>
          {session.max_players != null && count >= session.max_players && (
            <span className="font-medium text-rose-600 dark:text-rose-400">Full</span>
          )}
        </div>

        {players.length === 0 ? (
          <p className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-dashed border-slate-200 dark:border-slate-800 px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
            No one has signed up yet. Be the first to join the roster!
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {players.map((player) => {
              const isSelf = linkedPlayer?.id === player.player_id;
              return (
                <span
                  key={player.player_id}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-xl border px-2.5 py-1",
                    isSelf
                      ? "bg-brand-50/70 border-brand-200 dark:bg-brand-500/15 dark:border-brand-500/30"
                      : "bg-slate-50 border-slate-200/80 dark:bg-slate-900/75 dark:border-slate-800"
                  )}
                >
                  <PlayerChip name={player.name} gender={player.gender} compact />
                  {showAdminPaymentDots &&
                    (player.paid ? (
                      <span
                        title={
                          player.payment_method === "monzo"
                            ? "Paid via Monzo"
                            : "Marked paid"
                        }
                        className="inline-flex items-center text-brand-600 dark:text-brand-400"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                      </span>
                    ) : (
                      <span
                        title="Payment pending"
                        className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500"
                      />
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
                      aria-label={`Remove ${player.name} from session`}
                      title={`Remove ${player.name} from session roster`}
                      className="ml-0.5 rounded-md p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  function renderLiveHero(session: SessionInfo) {
    const formattedTime = formatStartTime(session.start_time);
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
              {!isOpen && (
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
              <span className="inline-flex items-center gap-1.5">
                <LayoutGrid className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                Up to {session.max_courts} courts
              </span>
              {session.match_count !== undefined && (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Trophy className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formatCount(session.match_count, "match", "matches")}
                </span>
              )}
            </div>
          </div>

          {isAdmin && (
            <div className="flex items-center gap-1">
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
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeletingSession(session)}
                aria-label={`Delete ${session.venue} session`}
                className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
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
              variant={linkedPlayer && !isSignedUp && isOpen ? "secondary" : "primary"}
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
    const formattedTime = formatStartTime(session.start_time);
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
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                {count}
                {session.max_players ? ` / ${session.max_players}` : ""} signed up
              </span>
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

        {renderRosterChips(session)}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/s/${session.uuid}`}>
              <Button variant="ghost" size="sm">
                <ExternalLink className="h-3.5 w-3.5" />
                Board
              </Button>
            </Link>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-1.5">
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
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeletingSession(session)}
                aria-label={`Delete ${session.venue} (${session.date})`}
                className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </div>
      </article>
    );
  }

  function renderPastRow(session: SessionInfo) {
    const formattedTime = formatStartTime(session.start_time);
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
                Payment pending
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>{formatSessionDate(session.date)}</span>
            {formattedTime && <span>{formattedTime}</span>}
            {formattedPrice && <span>{formattedPrice}</span>}
            {session.player_count !== undefined && (
              <span>{formatCount(session.player_count, "player")}</span>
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
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeletingSession(session)}
                aria-label={`Delete ${session.venue} (${session.date})`}
                className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }

  const liveSessions = sessions.filter((s) => resolveStatus(s) === "live");
  const upcomingSessions = sessions.filter((s) => resolveStatus(s) === "upcoming");
  const pastSessions = sessions.filter((s) => resolveStatus(s) === "past");

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Sessions</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {isAdmin
              ? "Schedule upcoming sessions for member sign-ups, run the live court board, or review past results."
              : "Sign up for upcoming club sessions to join the roster, follow live courts, or review past results."}
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => openCreateModal("upcoming")}>
              <CalendarPlus className="h-4 w-4" />
              Schedule session
            </Button>
            <Button onClick={() => openCreateModal("live")}>
              <Plus className="h-4 w-4" />
              Start session
            </Button>
          </div>
        )}
      </div>

      {/* Unlinked Player Info Banner */}
      {!linkedPlayer && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-sky-50/80 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 px-4 py-3 text-sm text-sky-900 dark:text-sky-200">
          <div className="flex items-start gap-2.5">
            <Info className="h-4 w-4 mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
            <p>
              {isAdmin
                ? "Link your account to a player profile in Roster & Members if you want to sign yourself up for sessions."
                : "Your account is not linked to a player profile yet. Ask a club admin to link your account so you can sign up for sessions."}
            </p>
          </div>
          {isAdmin && (
            <Link to={`/c/${slug}/roster`} className="shrink-0">
              <Button size="sm" variant="secondary">
                Link profile
              </Button>
            </Link>
          )}
        </div>
      )}

      {/* Filter Tabs: Upcoming / Past / All */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter sessions"
          className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/90 p-1"
        >
          {(
            [
              { id: "upcoming", label: "Upcoming" },
              { id: "past", label: "Past" },
              { id: "all", label: "All" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={cn(
                "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all cursor-pointer",
                filter === tab.id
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
            {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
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
      ) : filter === "upcoming" ? (
        <div className="space-y-6">
          {liveSessions.map((session) => renderLiveHero(session))}

          {upcomingSessions.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  Scheduled upcoming sessions
                </h2>
                <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                  {upcomingSessions.length} scheduled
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
      ) : filter === "past" ? (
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
            <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/80 dark:border-slate-800 px-5 py-8 text-sm text-slate-500 dark:text-slate-400 text-center">
              No sessions created yet.
            </div>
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

      {/* Create Session Modal (Admin) */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={createMode === "upcoming" ? "Schedule upcoming session" : "Start live session"}
        description={
          createMode === "upcoming"
            ? "Create a future session visible to club members so they can sign up onto the roster."
            : "Starting a new live session automatically ends any previous active session."
        }
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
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
              label={`Initial courts (0–${maxCourts})`}
              name="initial_courts"
              type="number"
              min={0}
              max={maxCourts}
              value={initialCourts}
              onChange={(e) => setInitialCourts(e.target.value)}
              required
            />
            <Input
              label="Max players (optional)"
              name="max_players"
              type="number"
              min={1}
              max={500}
              placeholder="Unlimited"
              value={maxPlayers}
              onChange={(e) => setMaxPlayers(e.target.value)}
            />
          </div>

          {monzoPaymentsEnabled && (
            <Input
              label="Session price (£ GBP)"
              name="session_price"
              type="number"
              min={0}
              max={9999.99}
              step="0.01"
              placeholder="0.00 (Free)"
              value={sessionPrice}
              onChange={(e) => setSessionPrice(e.target.value)}
              hint={
                settings?.default_session_price
                  ? `Pre-filled from club default (${formatGbp(settings.default_session_price)}). Set to 0 for a free session.`
                  : "Signed-up members will receive a clickable Monzo.me link for this amount."
              }
            />
          )}

          <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={signupOpen}
              onChange={(e) => setSignupOpen(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-600"
            />
            <span>Allow club members to sign up</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMutation.isPending}>
              {createMode === "upcoming" ? "Schedule session" : "Start session"}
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
              label="Max players (optional)"
              name="edit_max_players"
              type="number"
              min={1}
              max={500}
              placeholder="Unlimited"
              value={editMaxPlayers}
              onChange={(e) => setEditMaxPlayers(e.target.value)}
            />
            {(monzoPaymentsEnabled || editingSession?.price != null) && (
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

          <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={editSignupOpen}
              onChange={(e) => setEditSignupOpen(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-600"
            />
            <span>Allow club members to sign up</span>
          </label>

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
                  ` · ${formatCount(deletingSession.player_count, "player")}`}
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
