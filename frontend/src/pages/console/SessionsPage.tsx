import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar,
  Copy,
  ExternalLink,
  MapPin,
  Play,
  Plus,
  Power,
  Trophy,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { ApiError } from "@/api/client";
import {
  createClubSession,
  getClubSettings,
  listClubSessions,
  updateClubSession,
} from "@/api/tracker";
import type { SessionInfo } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

function formatSessionDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function SessionsPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [createOpen, setCreateOpen] = useState(false);
  const [venue, setVenue] = useState("Main Hall");
  const [sessionDate, setSessionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [initialCourts, setInitialCourts] = useState("4");

  const { data: settings } = useQuery({
    queryKey: ["club", slug, "settings"],
    queryFn: () => getClubSettings(slug),
  });

  const { data: sessions = [], isLoading } = useQuery({
    queryKey: ["club", slug, "sessions"],
    queryFn: () => listClubSessions(slug),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createClubSession(slug, {
        venue: venue.trim() || "Main Hall",
        session_date: sessionDate,
        active: true,
        initial_courts: Number(initialCourts) || 0,
      }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      setCreateOpen(false);
      notify("Session started");
      navigate(`/s/${created.uuid}`);
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not start session", "error");
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: (session: SessionInfo) =>
      updateClubSession(slug, session.uuid, { active: !session.active }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      notify(updated.active ? "Session reopened" : "Session ended");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update session", "error");
    },
  });

  const activeSession = sessions.find((s) => s.active) ?? null;
  const pastSessions = sessions.filter((s) => !s.active);
  const maxCourts = settings?.max_courts ?? 4;

  function copyShareLink(uuid: string) {
    const url = `${window.location.origin}/s/${uuid}`;
    navigator.clipboard?.writeText(url);
    notify("Live player link copied");
  }

  function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    createMutation.mutate();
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

        <Button
          onClick={() => {
            setInitialCourts(String(Math.min(4, maxCourts)));
            setCreateOpen(true);
          }}
        >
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
            <div className="space-y-1.5">
              <Badge tone="brand">Active Session</Badge>
              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                {activeSession.venue}
              </h2>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  {formatSessionDate(activeSession.date)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  Up to {activeSession.max_courts} courts
                </span>
              </div>
            </div>

            <Button
              variant="ghost"
              size="sm"
              loading={toggleActiveMutation.isPending}
              onClick={() => toggleActiveMutation.mutate(activeSession)}
            >
              <Power className="h-3.5 w-3.5" />
              End session
            </Button>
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
          <Button
            onClick={() => {
              setInitialCourts(String(Math.min(4, maxCourts)));
              setCreateOpen(true);
            }}
          >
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
                <div className="space-y-0.5">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {session.venue}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {formatSessionDate(session.date)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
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
                    onClick={() => toggleActiveMutation.mutate(session)}
                  >
                    Reopen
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
          <Input
            label="Venue"
            name="venue"
            value={venue}
            onChange={(e) => setVenue(e.target.value)}
            placeholder="e.g. Main Hall"
            required
          />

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
    </div>
  );
}
