import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { useAuth } from "@/context/AuthContext";
import { AuthPage } from "@/pages/auth/AuthPage";
import { OnboardingPage } from "@/pages/auth/OnboardingPage";
import { ConsoleLayout } from "@/pages/console/ConsoleLayout";
import { PaymentsPage } from "@/pages/console/PaymentsPage";
import { RosterPage } from "@/pages/console/RosterPage";
import { SessionsPage } from "@/pages/console/SessionsPage";
import { SettingsPage } from "@/pages/console/SettingsPage";
import { LivePlaceholderPage } from "@/pages/live/LivePlaceholderPage";
import { SummaryPlaceholderPage } from "@/pages/summary/SummaryPlaceholderPage";

function FullPageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-canvas">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-brand-700 border-t-transparent" />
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
  const { user, isLoading, adminClubs } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  const firstAdmin = adminClubs[0];
  return (
    <Navigate
      to={firstAdmin ? `/c/${firstAdmin.club.slug}/sessions` : "/onboarding"}
      replace
    />
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<AuthPage mode="login" />} />
      <Route path="/signup" element={<AuthPage mode="signup" />} />

      <Route
        path="/onboarding"
        element={
          <RequireAuth>
            <OnboardingPage />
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

      {/* Public / shareable session routes (implemented in Part 2) */}
      <Route path="/s/:uuid" element={<LivePlaceholderPage />} />
      <Route path="/s/:uuid/summary" element={<SummaryPlaceholderPage />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
