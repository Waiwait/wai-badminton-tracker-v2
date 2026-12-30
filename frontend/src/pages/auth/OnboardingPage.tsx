import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Building2,
  Clock,
  Lock,
  LogOut,
  Plus,
  Shield,
  UserCheck,
  UserPlus,
} from "lucide-react";

import { createClub, requestJoinClub, updateMe } from "@/api/accounts";
import { ApiError } from "@/api/client";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { BrandMark } from "./AuthPage";

function toSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function OnboardingPage() {
  const { user, isSuperadmin, canCreateClubs, setUser, refreshUser, logout } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [savingName, setSavingName] = useState(false);

  const [clubName, setClubName] = useState("");
  const [customSlug, setCustomSlug] = useState("");
  const [maxCourts, setMaxCourts] = useState("4");
  const [creating, setCreating] = useState(false);

  const [joinSlug, setJoinSlug] = useState("");
  const [joining, setJoining] = useState(false);

  const effectiveSlug = customSlug.trim() ? toSlug(customSlug) : toSlug(clubName);

  async function handleSaveDisplayName(e: FormEvent) {
    e.preventDefault();
    const cleaned = displayName.trim();
    if (!cleaned) return;
    setSavingName(true);
    try {
      const updated = await updateMe({ display_name: cleaned });
      setUser(updated);
      notify("Display name saved");
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "Could not save display name", "error");
    } finally {
      setSavingName(false);
    }
  }

  async function handleCreateClub(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const club = await createClub({
        name: clubName.trim(),
        slug: effectiveSlug || undefined,
        max_courts: Number(maxCourts) || 4,
      });
      await refreshUser();
      notify(`${club.name} created`);
      navigate(`/c/${club.slug}/sessions`);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "Could not create club", "error");
    } finally {
      setCreating(false);
    }
  }

  async function handleJoinClub(e: FormEvent) {
    e.preventDefault();
    const cleaned = toSlug(joinSlug);
    if (!cleaned) return;
    setJoining(true);
    try {
      await requestJoinClub(cleaned);
      await refreshUser();
      setJoinSlug("");
      notify("Join request sent — waiting for club admin approval");
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "Could not request to join club", "error");
    } finally {
      setJoining(false);
    }
  }

  const memberships = user?.memberships ?? [];

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <BrandMark />
            <div>
              <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 block leading-tight">
                Wai Badminton Tracker
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {user?.display_name ? `${user.display_name} · ${user.email}` : user?.email}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {isSuperadmin && (
              <Link to="/superadmin">
                <Button variant="secondary" size="sm">
                  <Shield className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  <span className="hidden sm:inline">Global Admin</span>
                  <span className="sm:hidden">Admin</span>
                </Button>
              </Link>
            )}
            <ThemeToggle />
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                try {
                  await logout();
                  navigate("/login", { replace: true });
                } catch (err) {
                  notify(err instanceof ApiError ? err.message : "Could not sign out", "error");
                }
              }}
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 sm:px-6 py-8 sm:py-10 space-y-8">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Your clubs
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {canCreateClubs
              ? "Open an existing club console, create a new club, or request to join one."
              : "Open an existing club console or request to join a club."}
          </p>
        </div>

        {user && !user.display_name && (
          <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-5 shadow-2xs">
            <form
              onSubmit={handleSaveDisplayName}
              className="flex flex-col sm:flex-row sm:items-end gap-3"
            >
              <div className="flex-1">
                <Input
                  label="Add your display name (optional)"
                  name="display_name"
                  placeholder="e.g. Alex Chen"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  autoComplete="name"
                />
              </div>
              <Button type="submit" variant="secondary" loading={savingName}>
                <UserCheck className="h-4 w-4" />
                Save name
              </Button>
            </form>
          </section>
        )}

        {memberships.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Memberships
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {memberships.map((m) => {
                const canManage =
                  m.status === "approved" && (m.role === "owner" || m.role === "admin");

                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-4 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {m.club.name}
                        </span>
                        {m.status === "approved" ? (
                          <Badge tone="brand">{m.role}</Badge>
                        ) : m.status === "pending" ? (
                          <Badge tone="amber">
                            <Clock className="h-3 w-3" />
                            Pending
                          </Badge>
                        ) : (
                          <Badge tone="rose">Declined</Badge>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        /c/{m.club.slug}
                        {m.linked_player ? ` · Linked as ${m.linked_player.name}` : ""}
                      </p>
                    </div>

                    {canManage && (
                      <Link to={`/c/${m.club.slug}/sessions`}>
                        <Button size="sm" variant="secondary">
                          Open
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-6 shadow-xs space-y-5 flex flex-col justify-between">
            {canCreateClubs ? (
              <>
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div className="space-y-0.5">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Create a new club
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Become the club owner and start running automated court sessions right away.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleCreateClub} className="space-y-4">
                  <Input
                    label="Club name"
                    name="club_name"
                    placeholder="e.g. London Smash"
                    value={clubName}
                    onChange={(e) => setClubName(e.target.value)}
                    required
                  />

                  <Input
                    label="Club code (URL slug)"
                    name="club_slug"
                    placeholder={effectiveSlug || "london-smash"}
                    value={customSlug}
                    onChange={(e) => setCustomSlug(e.target.value)}
                    hint={
                      effectiveSlug
                        ? `Members can request to join using code: ${effectiveSlug}`
                        : "Auto-generated from your club name."
                    }
                  />

                  <Input
                    label="Default max courts"
                    name="max_courts"
                    type="number"
                    min={1}
                    max={50}
                    value={maxCourts}
                    onChange={(e) => setMaxCourts(e.target.value)}
                    required
                  />

                  <Button type="submit" loading={creating} className="w-full">
                    <Plus className="h-4 w-4" />
                    Create club
                  </Button>
                </form>
              </>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                    <Lock className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Club creation is restricted
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      Only approved club creators can start a new club. Ask a superadmin to grant
                      your account club creator permissions, or join an existing club using a club
                      code.
                    </p>
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 p-3.5 text-xs text-slate-500 dark:text-slate-400">
                  Signed in as <span className="font-medium text-slate-700 dark:text-slate-300">{user?.email}</span>. Share this email with a superadmin to request club creator access.
                </div>
              </div>
            )}
          </section>

          <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-6 shadow-xs flex flex-col justify-between space-y-5">
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  <UserPlus className="h-5 w-5" />
                </div>
                <div className="space-y-0.5">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Join an existing club
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ask your club organizer for their club code. Once approved, they can link your
                    player profile.
                  </p>
                </div>
              </div>

              <form onSubmit={handleJoinClub} className="space-y-4">
                <Input
                  label="Club code"
                  name="join_slug"
                  placeholder="e.g. london-smash"
                  value={joinSlug}
                  onChange={(e) => setJoinSlug(e.target.value)}
                  required
                />

                <Button type="submit" variant="secondary" loading={joining} className="w-full">
                  Request to join
                </Button>
              </form>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 p-3.5 text-xs text-slate-500 dark:text-slate-400">
              Tip: Players do not need an account to view a live session board — organizers can
              share a direct session link anytime.
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
