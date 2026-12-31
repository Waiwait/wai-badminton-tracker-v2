import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Copy,
  Link2,
  LogOut,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  Users,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import {
  getClubInvite,
  listGlobalClubs,
  listGlobalUsers,
  rotateClubInvite,
  updateClubInvite,
  updateGlobalUser,
} from "@/api/accounts";
import { ApiError } from "@/api/client";
import type { GlobalUserAdmin, GlobalUserListResult } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import { BrandMark } from "@/pages/auth/AuthPage";

type UserFilter = "all" | "club_creators" | "superadmins" | "regular";

const ADMIN_PAGE_SIZE = 25;

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function GlobalAdminPage() {
  const { user, isSuperadmin, logout } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<"users" | "clubs">("users");
  const [userSearch, setUserSearch] = useState("");
  const [userFilter, setUserFilter] = useState<UserFilter>("all");
  const [usersPageNum, setUsersPageNum] = useState(1);

  const [clubSearch, setClubSearch] = useState("");
  const [clubsPageNum, setClubsPageNum] = useState(1);

  const [pendingUserId, setPendingUserId] = useState<number | null>(null);
  const [superadminTarget, setSuperadminTarget] = useState<{
    account: GlobalUserAdmin;
    promote: boolean;
  } | null>(null);

  const trimmedUserSearch = userSearch.trim();
  const trimmedClubSearch = clubSearch.trim();

  const {
    data: usersPage,
    isLoading: loadingUsers,
    isFetching: fetchingUsers,
  } = useQuery({
    queryKey: [
      "admin",
      "users",
      trimmedUserSearch,
      userFilter,
      usersPageNum,
      ADMIN_PAGE_SIZE,
    ],
    queryFn: () =>
      listGlobalUsers({
        q: trimmedUserSearch || undefined,
        roleFilter: userFilter,
        page: usersPageNum,
        pageSize: ADMIN_PAGE_SIZE,
      }),
    enabled: isSuperadmin,
  });

  const {
    data: clubsPage,
    isLoading: loadingClubs,
    isFetching: fetchingClubs,
  } = useQuery({
    queryKey: ["admin", "clubs", trimmedClubSearch, clubsPageNum, ADMIN_PAGE_SIZE],
    queryFn: () =>
      listGlobalClubs({
        q: trimmedClubSearch || undefined,
        page: clubsPageNum,
        pageSize: ADMIN_PAGE_SIZE,
      }),
    enabled: isSuperadmin,
  });

  const { data: adminsInvite } = useQuery({
    queryKey: ["club", "admins", "invite"],
    queryFn: () => getClubInvite("admins"),
    enabled: isSuperadmin,
    retry: false,
  });

  const toggleAdminsInviteMutation = useMutation({
    mutationFn: (enabled: boolean) => updateClubInvite("admins", enabled),
    onSuccess: (updated) => {
      queryClient.setQueryData(["club", "admins", "invite"], updated);
      notify(updated.invite_enabled ? "Club creator invite link enabled" : "Invite link disabled");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update invite link", "error");
    },
  });

  const rotateAdminsInviteMutation = useMutation({
    mutationFn: () => rotateClubInvite("admins"),
    onSuccess: (updated) => {
      queryClient.setQueryData(["club", "admins", "invite"], updated);
      notify("New club creator invite link generated (old link invalidated)");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not rotate invite link", "error");
    },
  });

  const updateUserMutation = useMutation({
    mutationFn: (args: {
      userId: number;
      payload: { can_create_clubs?: boolean; is_superuser?: boolean; is_active?: boolean };
      successMessage: string;
    }) => {
      setPendingUserId(args.userId);
      return updateGlobalUser(args.userId, args.payload);
    },
    onSuccess: (updated, vars) => {
      queryClient.setQueriesData<GlobalUserListResult>(
        { queryKey: ["admin", "users"] },
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((u) => (u.id === updated.id ? updated : u)),
              }
            : prev
      );
      queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
      setSuperadminTarget(null);
      notify(vars.successMessage);
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update user permissions", "error");
    },
    onSettled: () => {
      setPendingUserId(null);
    },
  });

  if (!isSuperadmin) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6 bg-canvas">
        <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4 shadow-xs">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <Shield className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Superadmin access required
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Only platform superadmins can view and manage global user permissions.
            </p>
          </div>
          <Link to="/onboarding" className="block">
            <Button className="w-full">Back to your clubs</Button>
          </Link>
        </div>
      </main>
    );
  }

  const users = usersPage?.items ?? [];
  const totalUsers = usersPage?.total_users ?? usersPage?.total ?? users.length;
  const clubCreatorCount = usersPage?.club_creator_count ?? 0;
  const superadminCount = usersPage?.superadmin_count ?? 0;
  const usersCurrentPage = usersPage?.page ?? usersPageNum;
  const usersTotalPages = usersPage?.total_pages ?? 1;
  const usersHasPrev = usersPage?.has_previous ?? usersCurrentPage > 1;
  const usersHasNext = usersPage?.has_next ?? usersCurrentPage < usersTotalPages;

  const clubs = clubsPage?.items ?? [];
  const totalClubs = clubsPage?.total ?? clubs.length;
  const clubsCurrentPage = clubsPage?.page ?? clubsPageNum;
  const clubsTotalPages = clubsPage?.total_pages ?? 1;
  const clubsHasPrev = clubsPage?.has_previous ?? clubsCurrentPage > 1;
  const clubsHasNext = clubsPage?.has_next ?? clubsCurrentPage < clubsTotalPages;

  function handleToggleClubCreator(target: GlobalUserAdmin) {
    const nextValue = !target.can_create_clubs;
    updateUserMutation.mutate({
      userId: target.id,
      payload: { can_create_clubs: nextValue },
      successMessage: nextValue
        ? `Granted club creator access to ${target.display_name || target.email}`
        : `Revoked club creator access from ${target.display_name || target.email}`,
    });
  }

  function handleConfirmSuperadmin() {
    if (!superadminTarget) return;
    const { account, promote } = superadminTarget;
    updateUserMutation.mutate({
      userId: account.id,
      payload: { is_superuser: promote },
      successMessage: promote
        ? `${account.display_name || account.email} is now a superadmin`
        : `Removed superadmin access from ${account.display_name || account.email}`,
    });
  }

  const filterButtons: { id: UserFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "club_creators", label: "Club creators" },
    { id: "superadmins", label: "Superadmins" },
    { id: "regular", label: "Regular" },
  ];

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface sticky top-0 z-30">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  Global Admin
                </span>
                <Badge tone="amber">Superadmin</Badge>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 truncate block">
                {user?.email}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Link to="/onboarding">
              <Button variant="secondary" size="sm">
                <Building2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Your clubs</span>
                <span className="sm:hidden">Clubs</span>
              </Button>
            </Link>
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
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 sm:px-6 py-8 space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Platform administration
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Control which users are allowed to create new clubs and monitor clubs across the
            platform.
          </p>
        </div>

        {/* Summary KPI Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total users</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {totalUsers}
            </p>
          </div>
          <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Club creators</p>
            <p className="mt-1 text-2xl font-bold text-brand-700 dark:text-brand-300 tabular-nums">
              {clubCreatorCount}
            </p>
          </div>
          <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Superadmins</p>
            <p className="mt-1 text-2xl font-bold text-amber-700 dark:text-amber-300 tabular-nums">
              {superadminCount}
            </p>
          </div>
          <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 shadow-2xs">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total clubs</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {totalClubs}
            </p>
          </div>
        </section>

        {/* Invite Club Creators Card (seeded 'admins' club) */}
        {adminsInvite && (
          <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-5 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <Link2 className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Club creator invite link
                    </h2>
                    <Badge tone={adminsInvite.invite_enabled ? "brand" : "neutral"}>
                      {adminsInvite.invite_enabled ? "Active" : "Disabled"}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Anyone who signs up through this link joins the{" "}
                    <span className="font-mono">admins</span> club and can create their own clubs
                    right away.
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={adminsInvite.invite_enabled}
                  disabled={toggleAdminsInviteMutation.isPending}
                  onChange={(e) => toggleAdminsInviteMutation.mutate(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-brand-700 dark:accent-brand-400 cursor-pointer"
                />
                <span>Link enabled</span>
              </label>
            </div>

            {adminsInvite.invite_enabled && adminsInvite.invite_url ? (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-300 truncate">
                  {adminsInvite.invite_url}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      navigator.clipboard?.writeText(adminsInvite.invite_url!);
                      notify("Club creator invite link copied");
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy link
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    loading={rotateAdminsInviteMutation.isPending}
                    onClick={() => rotateAdminsInviteMutation.mutate()}
                    title="Generate a new link and invalidate the previous one"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Rotate
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Turn the link back on above to invite new club organizers.
              </p>
            )}
          </section>
        )}

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label="Global admin sections"
          className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800/80 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "users"}
            onClick={() => setTab("users")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer",
              tab === "users"
                ? "bg-white dark:bg-surface text-slate-900 dark:text-slate-100 shadow-2xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            )}
          >
            <Users className="h-4 w-4" />
            Users
            <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs tabular-nums">
              {totalUsers}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "clubs"}
            onClick={() => setTab("clubs")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer",
              tab === "clubs"
                ? "bg-white dark:bg-surface text-slate-900 dark:text-slate-100 shadow-2xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            )}
          >
            <Building2 className="h-4 w-4" />
            Clubs
            <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs tabular-nums">
              {totalClubs}
            </span>
          </button>
        </div>

        {/* Users Tab */}
        {tab === "users" && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  value={userSearch}
                  onChange={(e) => {
                    setUserSearch(e.target.value);
                    setUsersPageNum(1);
                  }}
                  placeholder="Search by name or email..."
                  aria-label="Search users"
                  className="block w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 pl-9 pr-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:focus:ring-brand-400/20"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {filterButtons.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => {
                      setUserFilter(btn.id);
                      setUsersPageNum(1);
                    }}
                    className={cn(
                      "rounded-xl px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                      userFilter === btn.id
                        ? "bg-brand-700 text-white dark:bg-brand-600"
                        : "bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    )}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>

            {loadingUsers ? (
              <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Loading users...
              </div>
            ) : users.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No users match your current filter.
              </div>
            ) : (
              <div className="space-y-3">
                {users.map((account) => {
                  const isSelf = account.id === user?.id;
                  const isBusy = pendingUserId === account.id;

                  return (
                    <div
                      key={account.id}
                      className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
                    >
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {account.display_name || account.email}
                          </span>
                          {isSelf && <Badge tone="sky">You</Badge>}
                          {account.is_superuser ? (
                            <Badge tone="amber">
                              <Shield className="h-3 w-3" />
                              Superadmin
                            </Badge>
                          ) : account.can_create_clubs ? (
                            <Badge tone="brand">
                              <ShieldCheck className="h-3 w-3" />
                              Club Creator
                            </Badge>
                          ) : (
                            <Badge tone="neutral">Regular</Badge>
                          )}
                          {!account.is_active && <Badge tone="rose">Inactive</Badge>}
                        </div>

                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {account.email} · Joined {formatShortDate(account.date_joined)}
                        </p>

                        {account.clubs.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {account.clubs.map((c) => (
                              <span
                                key={`${account.id}-${c.club_id}`}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300"
                              >
                                <span className="font-medium">{c.club_name}</span>
                                <span className="text-slate-400 dark:text-slate-500">
                                  ({c.role}
                                  {c.status !== "approved" ? ` · ${c.status}` : ""})
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {account.is_superuser ? (
                          <>
                            <span className="text-xs text-slate-500 dark:text-slate-400 px-2">
                              Can always create clubs
                            </span>
                            {!isSelf && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={isBusy}
                                onClick={() =>
                                  setSuperadminTarget({ account, promote: false })
                                }
                              >
                                Revoke superadmin
                              </Button>
                            )}
                          </>
                        ) : (
                          <>
                            {account.can_create_clubs ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={isBusy}
                                onClick={() => handleToggleClubCreator(account)}
                              >
                                <ShieldOff className="h-3.5 w-3.5 text-rose-500" />
                                Revoke club creator
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="primary"
                                loading={isBusy}
                                onClick={() => handleToggleClubCreator(account)}
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Grant club creator
                              </Button>
                            )}

                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => setSuperadminTarget({ account, promote: true })}
                            >
                              <Shield className="h-3.5 w-3.5" />
                              Make superadmin
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {usersTotalPages > 1 && (
              <nav
                aria-label="Users pagination"
                className="flex items-center justify-between gap-3 pt-1"
              >
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Page {usersCurrentPage} of {usersTotalPages}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!usersHasPrev || fetchingUsers}
                    onClick={() => setUsersPageNum((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!usersHasNext || fetchingUsers}
                    onClick={() => setUsersPageNum((p) => p + 1)}
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </nav>
            )}
          </section>
        )}

        {/* Clubs Tab */}
        {tab === "clubs" && (
          <section className="space-y-4">
            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={clubSearch}
                onChange={(e) => {
                  setClubSearch(e.target.value);
                  setClubsPageNum(1);
                }}
                placeholder="Search clubs or owners..."
                aria-label="Search clubs"
                className="block w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 pl-9 pr-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:focus:ring-brand-400/20"
              />
            </div>

            {loadingClubs ? (
              <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Loading clubs...
              </div>
            ) : clubs.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No clubs found.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {clubs.map((club) => (
                  <div
                    key={club.id}
                    className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 p-5 shadow-2xs space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {club.name}
                          </h3>
                          {club.is_admin_club && <Badge tone="amber">System</Badge>}
                        </div>
                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                          /c/{club.slug}
                        </p>
                      </div>
                      <Badge tone="neutral">{club.max_courts} courts</Badge>
                    </div>

                    <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
                      <p className="truncate">
                        Owner{club.owners.length === 1 ? "" : "s"}:{" "}
                        <span className="text-slate-700 dark:text-slate-300">
                          {club.owners.length > 0 ? club.owners.join(", ") : "None"}
                        </span>
                      </p>
                      <p>
                        Created {formatShortDate(club.created_at)}
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-center">
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 py-2">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {club.member_count}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Members
                        </div>
                      </div>
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 py-2">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {club.player_count}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Players
                        </div>
                      </div>
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 py-2">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums flex items-center justify-center gap-1">
                          <CalendarDays className="h-3 w-3 text-slate-400" />
                          {club.session_count}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Sessions
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {clubsTotalPages > 1 && (
              <nav
                aria-label="Clubs pagination"
                className="flex items-center justify-between gap-3 pt-1"
              >
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Page {clubsCurrentPage} of {clubsTotalPages}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!clubsHasPrev || fetchingClubs}
                    onClick={() => setClubsPageNum((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!clubsHasNext || fetchingClubs}
                    onClick={() => setClubsPageNum((p) => p + 1)}
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </nav>
            )}
          </section>
        )}
      </main>

      <Modal
        open={Boolean(superadminTarget)}
        onClose={() => setSuperadminTarget(null)}
        title={
          superadminTarget?.promote
            ? "Promote user to superadmin?"
            : "Revoke superadmin access?"
        }
        description={
          superadminTarget
            ? superadminTarget.account.email
            : undefined
        }
      >
        {superadminTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {superadminTarget.promote
                ? "Superadmins can view all users and clubs, grant or revoke club creation permissions, and access Django Admin."
                : "This user will lose access to the Global Admin panel and Django Admin. Their existing club memberships will remain unchanged."}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSuperadminTarget(null)}
              >
                Cancel
              </Button>
              <Button
                variant={superadminTarget.promote ? "primary" : "danger"}
                size="sm"
                loading={updateUserMutation.isPending}
                onClick={handleConfirmSuperadmin}
              >
                {superadminTarget.promote ? "Promote to superadmin" : "Revoke superadmin"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
