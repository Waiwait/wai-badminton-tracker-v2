import type { ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";

import { Button } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";
import { GlobalAdminPage } from "@/pages/admin/GlobalAdminPage";
import { AuthPage } from "@/pages/auth/AuthPage";
import { InvitePage } from "@/pages/auth/InvitePage";
import { OnboardingPage } from "@/pages/auth/OnboardingPage";
import { VerifyMagicLinkPage } from "@/pages/auth/VerifyMagicLinkPage";
import { ConsoleLayout } from "@/pages/console/ConsoleLayout";
import { MembersPage } from "@/pages/console/MembersPage";
import { PlayerPage } from "@/pages/console/PlayerPage";
import { SessionsPage } from "@/pages/console/SessionsPage";
import { SettingsPage } from "@/pages/console/SettingsPage";
import { LiveSessionPage } from "@/pages/live/LiveSessionPage";
import { SessionSummaryPage } from "@/pages/summary/SessionSummaryPage";

function FullPageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-canvas">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-brand-700 dark:border-brand-400 border-t-transparent" />
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  if (isLoading) return <FullPageLoader />;
  if (!user) {
    const nextPath = `${location.pathname}${location.search}`;
    const loginUrl =
      nextPath && nextPath !== "/" ? `/login?next=${encodeURIComponent(nextPath)}` : "/login";
    return <Navigate to={loginUrl} replace />;
  }
  return <>{children}</>;
}

function RequireClubAdmin({ children }: { children: ReactNode }) {
  const { slug = "" } = useParams<{ slug: string }>();
  const { isAdminOf } = useAuth();
  if (!isAdminOf(slug)) {
    return (
      <div className="mx-auto max-w-md rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4 shadow-xs">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Club admin access required
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Only club admins can manage members or club settings.
        </p>
        <Link to={`/c/${slug}/sessions`} className="block">
          <Button className="w-full">Back to sessions</Button>
        </Link>
      </div>
    );
  }
  return <>{children}</>;
}

function HomeRedirect() {
  const { user, isLoading, adminClubs, approvedClubs, isSuperadmin } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  const firstClub =
    adminClubs.find((m) => !m.club.is_admin_club) ??
    approvedClubs.find((m) => !m.club.is_admin_club);
  if (firstClub) {
    return <Navigate to={`/c/${firstClub.club.slug}/sessions`} replace />;
  }
  return <Navigate to={isSuperadmin ? "/superadmin" : "/onboarding"} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<AuthPage />} />
      <Route path="/signup" element={<Navigate to="/login" replace />} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/auth/verify" element={<VerifyMagicLinkPage />} />

      <Route
        path="/onboarding"
        element={
          <RequireAuth>
            <OnboardingPage />
          </RequireAuth>
        }
      />

      <Route
        path="/superadmin"
        element={
          <RequireAuth>
            <GlobalAdminPage />
          </RequireAuth>
        }
      />

      <Route
        path="/c/:slug"
        element={
          <RequireAuth>
            <ConsoleLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="sessions" replace />} />
        <Route path="sessions" element={<SessionsPage />} />
        <Route path="player" element={<PlayerPage />} />
        <Route path="members" element={<MembersPage />} />
        <Route path="roster" element={<Navigate to="../members" replace />} />
        <Route path="payments" element={<Navigate to="../members?tab=payments" replace />} />
        <Route
          path="settings"
          element={
            <RequireClubAdmin>
              <SettingsPage />
            </RequireClubAdmin>
          }
        />
      </Route>

      {/* Public / shareable session routes */}
      <Route path="/s/:uuid" element={<LiveSessionPage />} />
      <Route path="/s/:uuid/summary" element={<SessionSummaryPage />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
