import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Mail,
  RefreshCw,
  UserPlus,
} from "lucide-react";

import {
  acceptInvite,
  fetchAuthConfig,
  getGoogleLoginUrl,
  getInviteInfo,
  requestEmailLogin,
  verifyEmailLogin,
} from "@/api/accounts";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { BrandMark } from "./AuthPage";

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

export function InvitePage() {
  const { token = "" } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { user, isLoading: authLoading, setUser, isMemberOf, canCreateClubs } = useAuth();

  const {
    data: invite,
    isLoading: inviteLoading,
    isError: inviteError,
  } = useQuery({
    queryKey: ["invite", token],
    queryFn: () => getInviteInfo(token),
    enabled: Boolean(token),
    retry: false,
  });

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
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const acceptMutation = useMutation({
    mutationFn: () => acceptInvite(token),
    onSuccess: (updated) => {
      setUser(updated);
      if (invite?.is_admin_club) {
        notify("Club creator access unlocked — you can now create your club");
        navigate("/onboarding", { replace: true });
      } else if (invite) {
        notify(`Welcome to ${invite.club_name}!`);
        navigate(`/c/${invite.club_slug}/sessions`, { replace: true });
      }
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not accept invite", "error");
    },
  });

  async function handleRequestEmail(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      await requestEmailLogin(email.trim(), token);
      setStep("verify");
      setCode("");
      setResendCooldown(30);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not send sign-in email. Please try again."
      );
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
      await requestEmailLogin(email.trim(), token);
      setResendCooldown(30);
      setInfo("We sent a fresh link and 6-digit code. Check your spam folder if it doesn't arrive.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not resend email.");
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
        invite_token: token,
      });
      setUser(account);
      if (invite?.is_admin_club) {
        navigate("/onboarding", { replace: true });
      } else if (invite) {
        navigate(`/c/${invite.club_slug}/sessions`, { replace: true });
      } else {
        navigate("/onboarding", { replace: true });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not verify code. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (inviteLoading || authLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-canvas">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-brand-700 dark:border-brand-400 border-t-transparent" />
      </main>
    );
  }

  if (inviteError || !invite) {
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
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Invite link unavailable
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                This invite link is invalid or has been turned off. Ask your club organizer for a
                fresh link.
              </p>
            </div>
            <Link to="/login" className="block">
              <Button className="w-full" size="lg">
                Go to sign in
              </Button>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const alreadyJoined = invite.is_admin_club
    ? canCreateClubs && isMemberOf(invite.club_slug)
    : isMemberOf(invite.club_slug);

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
              {step === "verify"
                ? "Check your email"
                : invite.is_admin_club
                  ? "Create your badminton club"
                  : `Join ${invite.club_name}`}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {step === "verify"
                ? `We sent a sign-in link and 6-digit code to ${email.trim()}.`
                : invite.is_admin_club
                  ? "You've been invited to set up and run your own club on Wai Badminton."
                  : `You've been invited to join ${invite.club_name}.`}
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-xs p-6 space-y-5">
          {user ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                <p className="text-slate-400 dark:text-slate-500">Signed in as</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                  {user.display_name ? `${user.display_name} (${user.email})` : user.email}
                </p>
              </div>

              {alreadyJoined ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 rounded-xl bg-brand-50/70 dark:bg-brand-500/15 border border-brand-200/80 dark:border-brand-500/30 px-3.5 py-2.5 text-xs font-medium text-brand-900 dark:text-brand-200">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {invite.is_admin_club
                      ? "You already have access to create clubs."
                      : `You're already a member of ${invite.club_name}.`}
                  </div>
                  <Link
                    to={invite.is_admin_club ? "/onboarding" : `/c/${invite.club_slug}/sessions`}
                    className="block"
                  >
                    <Button className="w-full" size="lg">
                      {invite.is_admin_club ? "Create a club" : `Open ${invite.club_name}`}
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                </div>
              ) : (
                <Button
                  className="w-full"
                  size="lg"
                  loading={acceptMutation.isPending}
                  onClick={() => acceptMutation.mutate()}
                >
                  {invite.is_admin_club ? (
                    <>
                      <Building2 className="h-4 w-4" />
                      Accept invite &amp; continue
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" />
                      Join {invite.club_name}
                    </>
                  )}
                </Button>
              )}
            </div>
          ) : step === "email" ? (
            <>
              {googleEnabled && (
                <a
                  href={getGoogleLoginUrl(undefined, token)}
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
                    placeholder="you@example.com"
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
                Verify &amp; join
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
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-brand-700 hover:underline dark:text-brand-300">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
