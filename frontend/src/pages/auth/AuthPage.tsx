import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Mail, RefreshCw } from "lucide-react";

import {
  fetchAuthConfig,
  getGoogleLoginUrl,
  requestEmailLogin,
  verifyEmailLogin,
} from "@/api/accounts";
import { ApiError } from "@/api/client";
import type { Account } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useAuth } from "@/context/AuthContext";

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  google_cancelled: "Google sign-in was cancelled. You can try again anytime.",
  google_not_configured: "Google sign-in is not configured on this server yet.",
  google_state_mismatch: "Your sign-in session expired. Please try continuing with Google again.",
  google_unverified_email: "Your Google account must have a verified email address to sign in.",
  google_conflict: "This email is already linked to a different Google account.",
  account_disabled: "This account has been disabled. Contact a club administrator for help.",
  invite_required: "No account found. Ask your club organizer for an invite link to sign up.",
  invalid_invite: "That invite link is invalid or has been disabled.",
  google_failed: "Google sign-in could not be completed. Please try again.",
};

export function BrandMark() {
  return (
    <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-700 dark:bg-brand-600 text-white shadow-xs">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M5 19 19 5" />
        <path d="M12 5h7v7" />
        <circle cx="7" cy="17" r="3" />
      </svg>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.27V6.62H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4-3.11Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.27 6.62l4 3.11C6.22 6.88 8.87 4.77 12 4.77Z"
      />
    </svg>
  );
}

function getPostLoginPath(account: Account, requestedNext: string | null): string {
  if (requestedNext && requestedNext.startsWith("/") && !requestedNext.startsWith("//")) {
    return requestedNext;
  }
  const regularMemberships = account.memberships.filter(
    (m) => m.status === "approved" && !m.club.is_admin_club
  );
  const firstAdmin = regularMemberships.find((m) => m.role === "owner" || m.role === "admin");
  const firstClub = firstAdmin ?? regularMemberships[0];
  return firstClub ? `/c/${firstClub.club.slug}/sessions` : "/onboarding";
}

export function AuthPage() {
  const { user, adminClubs, approvedClubs, setUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const oauthErrorKey = searchParams.get("error");
  const nextParam = searchParams.get("next");

  const { data: authConfig } = useQuery({
    queryKey: ["auth", "config"],
    queryFn: fetchAuthConfig,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const googleEnabled = authConfig?.google_enabled ?? false;
  const emailEnabled = authConfig?.email_enabled ?? true;

  const [step, setStep] = useState<"email" | "verify">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(
    oauthErrorKey ? (OAUTH_ERROR_MESSAGES[oauthErrorKey] ?? OAUTH_ERROR_MESSAGES.google_failed) : null
  );
  const [info, setInfo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (oauthErrorKey) {
      setError(OAUTH_ERROR_MESSAGES[oauthErrorKey] ?? OAUTH_ERROR_MESSAGES.google_failed);
    }
  }, [oauthErrorKey]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  if (user) {
    const firstRegular =
      adminClubs.find((m) => !m.club.is_admin_club) ??
      approvedClubs.find((m) => !m.club.is_admin_club);
    return (
      <Navigate
        to={firstRegular ? `/c/${firstRegular.club.slug}/sessions` : "/onboarding"}
        replace
      />
    );
  }

  async function handleRequestEmail(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);

    try {
      await requestEmailLogin(email.trim());
      setStep("verify");
      setCode("");
      setResendCooldown(30);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send sign-in email. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResend() {
    if (resendCooldown > 0 || submitting) return;
    setError(null);
    setInfo(null);
    setSubmitting(true);

    try {
      await requestEmailLogin(email.trim());
      setResendCooldown(30);
      setInfo("We sent a fresh sign-in link and 6-digit code.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not resend sign-in email.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyCode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);

    try {
      const account = await verifyEmailLogin({
        email: email.trim(),
        code: code.trim(),
      });
      setUser(account);
      navigate(getPostLoginPath(account, nextParam), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not verify code. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="relative min-h-screen flex flex-col items-center justify-center px-4 py-12 bg-canvas">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-3">
          <div className="flex justify-center">
            <BrandMark />
          </div>
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              {step === "verify" ? "Check your email" : "Sign in to Wai Badminton"}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {step === "verify"
                ? `We sent a sign-in link and 6-digit code to ${email.trim()}.`
                : "Courts, match rotations, and club nights in one place."}
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-xs p-6 space-y-5">
          {step === "email" ? (
            <>
              {googleEnabled && (
                <a
                  href={getGoogleLoginUrl(nextParam ?? undefined)}
                  className="inline-flex w-full h-11 items-center justify-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 px-4 text-sm font-medium text-slate-800 dark:text-slate-100 shadow-2xs transition-all duration-150 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 active:bg-slate-100 dark:active:bg-slate-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-400/30"
                >
                  <GoogleMark />
                  Continue with Google
                </a>
              )}

              {googleEnabled && emailEnabled && (
                <div className="relative">
                  <div className="absolute inset-0 flex items-center" aria-hidden="true">
                    <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                  </div>
                  <div className="relative flex justify-center text-xs">
                    <span className="bg-white dark:bg-surface px-2.5 text-slate-400 dark:text-slate-500">
                      or continue with email
                    </span>
                  </div>
                </div>
              )}

              {emailEnabled && (
                <form onSubmit={handleRequestEmail} className="space-y-4">
                  <Input
                    label="Email address"
                    name="email"
                    type="email"
                    placeholder="you@club.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                  />

                  {error && (
                    <div
                      role="alert"
                      className="rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200/80 dark:border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                    >
                      {error}
                    </div>
                  )}

                  <Button type="submit" loading={submitting} className="w-full" size="lg">
                    <Mail className="h-4 w-4" />
                    Send sign-in link &amp; code
                  </Button>
                </form>
              )}

              {!emailEnabled && error && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200/80 dark:border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              {!googleEnabled && !emailEnabled && (
                <div
                  role="alert"
                  className="rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-300 space-y-1"
                >
                  <p className="font-semibold">Sign-in provider not configured</p>
                  <p>
                    Configure Google OAuth (<code>GOOGLE_CLIENT_ID</code> &amp;{" "}
                    <code>GOOGLE_CLIENT_SECRET</code>) or an email provider (
                    <code>BREVO_API_KEY</code> or <code>EMAIL_HOST</code>) to enable sign-in.
                  </p>
                </div>
              )}
            </>
          ) : (
            <form onSubmit={handleVerifyCode} className="space-y-4">
              <div className="rounded-xl bg-brand-50/70 dark:bg-brand-500/15 border border-brand-100 dark:border-brand-500/30 px-3.5 py-3 text-xs text-brand-900 dark:text-brand-200 space-y-1">
                <p>Open the link in your email or enter the 6-digit code below.</p>
                <p className="text-brand-800/80 dark:text-brand-300/85">
                  Don&apos;t see it? Check your spam or junk folder.
                </p>
              </div>

              <Input
                label="6-digit verification code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                maxLength={7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="text-center font-mono text-lg tracking-[0.3em]"
                autoFocus
                required
              />

              {info && (
                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                  {info}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200/80 dark:border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              <Button type="submit" loading={submitting} className="w-full" size="lg">
                Verify &amp; sign in
              </Button>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setStep("email");
                    setError(null);
                    setInfo(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Use another email
                </button>

                <button
                  type="button"
                  disabled={resendCooldown > 0 || submitting}
                  onClick={handleResend}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 dark:text-brand-400 hover:text-brand-800 dark:hover:text-brand-300 disabled:text-slate-400 dark:disabled:text-slate-600 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend email"}
                </button>
              </div>
            </form>
          )}
        </div>

        <p className="text-center text-xs text-slate-500 dark:text-slate-400">
          New here? Ask your club organizer for an invite link.
        </p>
      </div>
    </main>
  );
}
