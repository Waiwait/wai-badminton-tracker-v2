import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { useAuth } from "@/context/AuthContext";
import { GlobalAdminPage } from "@/pages/admin/GlobalAdminPage";
import { AuthPage } from "@/pages/auth/AuthPage";
import { OnboardingPage } from "@/pages/auth/OnboardingPage";
import { VerifyMagicLinkPage } from "@/pages/auth/VerifyMagicLinkPage";
import { ConsoleLayout } from "@/pages/console/ConsoleLayout";
import { PaymentsPage } from "@/pages/console/PaymentsPage";
import { RosterPage } from "@/pages/console/RosterPage";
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
  if (isLoading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function HomeRedirect() {
  const { user, isLoading, adminClubs, isSuperadmin } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  const firstAdmin = adminClubs[0];
  if (firstAdmin) {
    return <Navigate to={`/c/${firstAdmin.club.slug}/sessions`} replace />;
  }
  return <Navigate to={isSuperadmin ? "/superadmin" : "/onboarding"} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<AuthPage />} />
      <Route path="/signup" element={<Navigate to="/login" replace />} />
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
        <Route path="roster" element={<RosterPage />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      {/* Public / shareable session routes */}
      <Route path="/s/:uuid" element={<LiveSessionPage />} />
      <Route path="/s/:uuid/summary" element={<SessionSummaryPage />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
