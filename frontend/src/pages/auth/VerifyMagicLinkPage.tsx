import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle } from "lucide-react";

import { verifyEmailLogin } from "@/api/accounts";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/Button";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useAuth } from "@/context/AuthContext";
import { BrandMark } from "./AuthPage";

export function VerifyMagicLinkPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const token = searchParams.get("token")?.trim() ?? "";
  const nextParam = searchParams.get("next");

  const [error, setError] = useState<string | null>(
    token ? null : "This sign-in link is missing a verification token."
  );
  const startedRef = useRef(false);

  useEffect(() => {
    if (!token || startedRef.current) return;
    startedRef.current = true;

    verifyEmailLogin({ token })
      .then((account) => {
        setUser(account);
        if (nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//")) {
          navigate(nextParam, { replace: true });
          return;
        }
        if (account.invited_club_slug) {
          const invitedMembership = account.memberships.find(
            (m) => m.club.slug === account.invited_club_slug
          );
          if (invitedMembership?.club.is_admin_club) {
            navigate("/onboarding", { replace: true });
            return;
          }
          navigate(`/c/${account.invited_club_slug}/sessions`, { replace: true });
          return;
        }
        const regularApproved = account.memberships.filter(
          (m) => m.status === "approved" && !m.club.is_admin_club
        );
        const firstAdmin = regularApproved.find((m) => m.role === "owner" || m.role === "admin");
        const firstClub = firstAdmin ?? regularApproved[0];
        navigate(firstClub ? `/c/${firstClub.club.slug}/sessions` : "/onboarding", {
          replace: true,
        });
      })
      .catch((err) => {
        setError(
          err instanceof ApiError
            ? err.message
            : "This sign-in link is invalid or has expired. Please request a new one."
        );
      });
  }, [navigate, nextParam, setUser, token]);

  return (
    <main className="relative min-h-screen flex flex-col items-center justify-center px-4 py-12 bg-canvas">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-sm space-y-6">
        <div className="flex justify-center">
          <BrandMark />
        </div>

        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-xs p-6 text-center space-y-4">
          {error ? (
            <>
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Sign-in link expired
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400">{error}</p>
              </div>
              <Link to="/login" className="block">
                <Button className="w-full" size="lg">
                  Back to sign in
                </Button>
              </Link>
            </>
          ) : (
            <>
              <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-brand-700 dark:border-brand-400 border-t-transparent" />
              <div className="space-y-1">
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Signing you in…
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Verifying your magic link. You&apos;ll be redirected in a moment.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
