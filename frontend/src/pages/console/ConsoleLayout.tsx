import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  ChevronDown,
  LogOut,
  PlusCircle,
  Settings,
  Shield,
  User,
  Users,
} from "lucide-react";
import { Link, NavLink, Outlet, useNavigate, useParams } from "react-router-dom";

import { listClubMemberships } from "@/api/accounts";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/Button";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import { BrandMark } from "@/pages/auth/AuthPage";

export function ConsoleLayout() {
  const { slug = "" } = useParams<{ slug: string }>();
  const {
    user,
    isSuperadmin,
    canCreateClubs,
    approvedClubs,
    isAdminOf,
    isMemberOf,
    getMembership,
    logout,
  } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  async function handleLogout() {
    try {
      await logout();
      navigate("/login", { replace: true });
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "Could not sign out", "error");
    }
  }

  const currentMembership = getMembership(slug);
  const isMember = isMemberOf(slug);
  const isAdmin = isAdminOf(slug);

  const { data: pendingMembershipsPage } = useQuery({
    queryKey: ["club", slug, "memberships", "pending-count"],
    queryFn: () => listClubMemberships(slug, { status: "pending", pageSize: 1 }),
    enabled: isAdmin,
    refetchInterval: 30_000,
  });

  if (!isMember || !currentMembership) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6 bg-canvas">
        <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4 shadow-xs">
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Club membership required
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            You do not have an approved membership for <span className="font-mono">{slug}</span>.
          </p>
          <Link to="/onboarding" className="block">
            <Button className="w-full">Back to your clubs</Button>
          </Link>
        </div>
      </main>
    );
  }

  const switchableClubs = approvedClubs.filter(
    (m) => !m.club.is_admin_club || m.club.slug === slug
  );

  const pendingBadgeCount =
    pendingMembershipsPage?.pending_count ?? pendingMembershipsPage?.total ?? 0;

  const navItems = isAdmin
    ? [
        { to: `/c/${slug}/sessions`, label: "Sessions", icon: CalendarDays, badge: 0 },
        {
          to: `/c/${slug}/members`,
          label: "Members",
          icon: Users,
          badge: pendingBadgeCount,
        },
        { to: `/c/${slug}/player`, label: "Player", icon: User, badge: 0 },
        { to: `/c/${slug}/settings`, label: "Settings", icon: Settings, badge: 0 },
      ]
    : [
        { to: `/c/${slug}/sessions`, label: "Sessions", icon: CalendarDays, badge: 0 },
        { to: `/c/${slug}/members`, label: "Members", icon: Users, badge: 0 },
        { to: `/c/${slug}/player`, label: "Player", icon: User, badge: 0 },
      ];

  return (
    <div className="min-h-screen bg-canvas flex flex-col md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {currentMembership.club.name}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {isAdmin
                  ? "Club Console"
                  : currentMembership.linked_player
                    ? `Member · ${currentMembership.linked_player.name}`
                    : "Club Member"}
              </div>
            </div>
          </div>

          {switchableClubs.length > 1 && (
            <div className="relative">
              <select
                aria-label="Switch club"
                value={slug}
                onChange={(e) => navigate(`/c/${e.target.value}/sessions`)}
                className="w-full appearance-none rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/90 px-3 py-1.5 pr-8 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none cursor-pointer"
              >
                {switchableClubs.map((m) => (
                  <option key={m.club.slug} value={m.club.slug}>
                    {m.club.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            </div>
          )}
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Club navigation">
          {navItems.map(({ to, label, icon: Icon, badge }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  "flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-brand-50 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/80 dark:hover:text-slate-100"
                )
              }
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4" />
                {label}
              </span>
              {badge > 0 && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-500/20 px-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                  {badge}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
          <ThemeToggle variant="sidebar" />

          {isSuperadmin && (
            <Link
              to="/superadmin"
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10 transition-colors"
            >
              <Shield className="h-4 w-4" />
              Global Admin
            </Link>
          )}

          <Link
            to="/onboarding"
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition-colors"
          >
            <PlusCircle className="h-4 w-4" />
            {canCreateClubs ? "All clubs / Create new" : "All clubs"}
          </Link>

          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                {user?.display_name || user?.email}
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate">{user?.email}</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="md:hidden sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-surface/95 backdrop-blur px-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandMark />
          <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
            {currentMembership.club.name}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <ThemeToggle />
          {isSuperadmin && (
            <Link
              to="/superadmin"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10"
            >
              <Shield className="h-3.5 w-3.5" />
              Admin
            </Link>
          )}
          <Link
            to="/onboarding"
            className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Clubs
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Sign out"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className={cn("flex-1 md:pl-64 md:pb-8", navItems.length > 1 ? "pb-20" : "pb-8")}>
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <Outlet />
        </div>
      </main>

      {/* Mobile Bottom Tab Bar */}
      {navItems.length > 1 && (
        <nav
          aria-label="Mobile club navigation"
          className={cn(
            "md:hidden fixed bottom-0 inset-x-0 z-30 grid border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-surface/95 backdrop-blur",
            navItems.length === 4
              ? "grid-cols-4"
              : navItems.length === 3
                ? "grid-cols-3"
                : "grid-cols-2"
          )}
        >
          {navItems.map(({ to, label, icon: Icon, badge }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  "relative flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium transition-colors",
                  isActive
                    ? "text-brand-700 dark:text-brand-400"
                    : "text-slate-500 dark:text-slate-400"
                )
              }
            >
              <span className="relative">
                <Icon className="h-5 w-5" />
                {badge > 0 && (
                  <span className="absolute -top-1 -right-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                    {badge}
                  </span>
                )}
              </span>
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
