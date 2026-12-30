import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Calendar,
  Copy,
  ExternalLink,
  LayoutGrid,
  MapPin,
  Pencil,
  Play,
  Plus,
  Power,
  Trash2,
  Trophy,
  Users,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { ApiError } from "@/api/client";
import {
  createClubSession,
  deleteClubSession,
  getClubSettings,
  listClubSessions,
  updateClubSession,
} from "@/api/tracker";
import type { SessionInfo } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { formatSessionDate, getTodayLocalIsoDate } from "@/lib/utils";

const CUSTOM_VENUE_VALUE = "__custom__";

function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function SessionsPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  // Start Session Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedVenue, setSelectedVenue] = useState("Main Hall");
  const [customVenue, setCustomVenue] = useState("");
  const [saveCustomVenue, setSaveCustomVenue] = useState(true);
  const [sessionDate, setSessionDate] = useState(getTodayLocalIsoDate);
  const [initialCourts, setInitialCourts] = useState("4");

  // Edit Session Modal state
  const [editingSession, setEditingSession] = useState<SessionInfo | null>(null);
  const [editSelectedVenue, setEditSelectedVenue] = useState("Main Hall");
  const [editCustomVenue, setEditCustomVenue] = useState("");
  const [editSaveCustomVenue, setEditSaveCustomVenue] = useState(true);
  const [editDate, setEditDate] = useState(getTodayLocalIsoDate);

  // Delete Session Modal state
  const [deletingSession, setDeletingSession] = useState<SessionInfo | null>(null);

  // Per-session active toggle tracking
  const [togglingUuid, setTogglingUuid] = useState<string | null>(null);

  const { data: settings } = useQuery({
    queryKey: ["club", slug, "settings"],
    queryFn: () => getClubSettings(slug),
  });

  const { data: sessions = [], isLoading } = useQuery({
    queryKey: ["club", slug, "sessions"],
    queryFn: () => listClubSessions(slug),
  });

  const savedVenues =
    settings === undefined
      ? ["Main Hall"]
      : (settings.venues ?? []).filter((v) => v.trim().length > 0);
  const maxCourts = settings?.max_courts ?? 4;

  function openCreateModal() {
    if (savedVenues.length > 0) {
      setSelectedVenue(savedVenues[0]);
      setCustomVenue("");
    } else {
      setSelectedVenue(CUSTOM_VENUE_VALUE);
      setCustomVenue("Main Hall");
    }
    setSaveCustomVenue(true);
    setSessionDate(getTodayLocalIsoDate());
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
  }

  const createMutation = useMutation({
    mutationFn: () => {
      const isCustom = selectedVenue === CUSTOM_VENUE_VALUE;
      const resolvedVenue = (isCustom ? customVenue : selectedVenue).trim() || "Main Hall";
      return createClubSession(slug, {
        venue: resolvedVenue,
        session_date: sessionDate,
        active: true,
        initial_courts: Number(initialCourts) || 0,
        save_venue: isCustom && saveCustomVenue,
      });
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      if (selectedVenue === CUSTOM_VENUE_VALUE && saveCustomVenue) {
        queryClient.invalidateQueries({ queryKey: ["club", slug, "settings"] });
      }
      setCreateOpen(false);
      notify("Session started");
      navigate(`/s/${created.uuid}`);
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not start session", "error");
    },
  });

  const editMutation = useMutation({
    mutationFn: () => {
      if (!editingSession) throw new Error("No session selected");
      const isCustom = editSelectedVenue === CUSTOM_VENUE_VALUE;
      const resolvedVenue = (isCustom ? editCustomVenue : editSelectedVenue).trim() || "Main Hall";
      return updateClubSession(slug, editingSession.uuid, {
        venue: resolvedVenue,
        session_date: editDate,
        save_venue: isCustom && editSaveCustomVenue,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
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
    mutationFn: (session: SessionInfo) => {
      setTogglingUuid(session.uuid);
      return updateClubSession(slug, session.uuid, { active: !session.active });
    },
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      notify(updated.active ? "Session reopened" : "Session ended");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update session", "error");
    },
    onSettled: () => {
      setTogglingUuid(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (sessionUuid: string) => deleteClubSession(slug, sessionUuid),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "payments"] });
      setDeletingSession(null);
      notify("Session deleted");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not delete session", "error");
    },
  });

  const activeSession = sessions.find((s) => s.active) ?? null;
  const pastSessions = sessions.filter((s) => !s.active);

  const editVenueOptions = editingSession
    ? savedVenues.some((v) => v.toLowerCase() === editingSession.venue.trim().toLowerCase())
      ? savedVenues
      : [editingSession.venue, ...savedVenues]
    : savedVenues;

  function copyShareLink(uuid: string) {
    const url = `${window.location.origin}/s/${uuid}`;
    navigator.clipboard?.writeText(url);
    notify("Live player link copied");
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Sessions</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Start tonight&apos;s club session, share the live court board, or review past results.
          </p>
        </div>

        <Button onClick={openCreateModal}>
          <Plus className="h-4 w-4" />
          Start session
        </Button>
      </div>

      {/* Active Session Hero */}
      {isLoading ? (
        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 animate-pulse space-y-3">
          <div className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-6 w-56 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-10 w-40 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
        </div>
      ) : activeSession ? (
        <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-xs p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <Badge tone="brand">Active Session</Badge>
              <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900 dark:text-slate-100">
                <MapPin className="h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400" />
                <span className="truncate">{activeSession.venue}</span>
              </h2>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formatSessionDate(activeSession.date)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <LayoutGrid className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  Up to {activeSession.max_courts} courts
                </span>
                {activeSession.player_count !== undefined && (
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Users className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                    {formatCount(activeSession.player_count, "player")}
                  </span>
                )}
                {activeSession.match_count !== undefined && (
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Trophy className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                    {formatCount(activeSession.match_count, "match", "matches")}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => openEditModal(activeSession)}
                aria-label={`Edit ${activeSession.venue} session`}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
              <Button
                variant="ghost"
                size="sm"
                loading={togglingUuid === activeSession.uuid}
                onClick={() => toggleActiveMutation.mutate(activeSession)}
              >
                <Power className="h-3.5 w-3.5" />
                End session
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeletingSession(activeSession)}
                aria-label={`Delete ${activeSession.venue} session`}
                className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Link to={`/s/${activeSession.uuid}`}>
              <Button size="lg">
                <Play className="h-4 w-4" />
                Open Live Board
              </Button>
            </Link>

            <Button
              variant="secondary"
              size="lg"
              onClick={() => copyShareLink(activeSession.uuid)}
            >
              <Copy className="h-4 w-4" />
              Copy Player Link
            </Button>

            <Link to={`/s/${activeSession.uuid}/summary`}>
              <Button variant="secondary" size="lg">
                <Trophy className="h-4 w-4" />
                Summary
              </Button>
            </Link>
          </div>
        </section>
      ) : (
        <section className="rounded-2xl bg-white dark:bg-surface border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
            <Calendar className="h-6 w-6" />
          </div>
          <div className="space-y-1 max-w-sm mx-auto">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              No active session right now
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Start a session to open courts, check in waiting players, and run fair matchmaking.
            </p>
          </div>
          <Button onClick={openCreateModal}>
            <Plus className="h-4 w-4" />
            Start tonight&apos;s session
          </Button>
        </section>
      )}

      {/* Past Sessions */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            Past sessions
          </h2>
          <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
            {pastSessions.length} total
          </span>
        </div>

        {pastSessions.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/80 dark:border-slate-800 px-5 py-6 text-sm text-slate-500 dark:text-slate-400 text-center">
            Completed sessions will appear here with their leaderboards.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
            {pastSessions.map((session) => (
              <div
                key={session.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                    <span className="truncate">{session.venue}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{formatSessionDate(session.date)}</span>
                    {session.player_count !== undefined && (
                      <span>{formatCount(session.player_count, "player")}</span>
                    )}
                    {session.match_count !== undefined && (
                      <span>{formatCount(session.match_count, "match", "matches")}</span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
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
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={togglingUuid === session.uuid}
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
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Start Session Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Start new session"
        description="Starting a new active session automatically ends any previous active session."
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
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

          <Input
            label="Session date"
            name="session_date"
            type="date"
            value={sessionDate}
            onChange={(e) => setSessionDate(e.target.value)}
            required
          />

          <Input
            label={`Initial courts (0–${maxCourts})`}
            name="initial_courts"
            type="number"
            min={0}
            max={maxCourts}
            value={initialCourts}
            onChange={(e) => setInitialCourts(e.target.value)}
            hint="You can add or disable courts anytime on the live board."
            required
          />

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMutation.isPending}>
              Start session
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Session Modal */}
      <Modal
        open={Boolean(editingSession)}
        onClose={() => setEditingSession(null)}
        title="Edit session"
        description="Update this session's location or date."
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

          <Input
            label="Session date"
            name="edit_session_date"
            type="date"
            value={editDate}
            onChange={(e) => setEditDate(e.target.value)}
            required
          />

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

      {/* Delete Session Confirmation Modal */}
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
                <Badge tone={deletingSession.active ? "brand" : "neutral"}>
                  {deletingSession.active ? "Active" : "Past"}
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
    </div>
  );
}
