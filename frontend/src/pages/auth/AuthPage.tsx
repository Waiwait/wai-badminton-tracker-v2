import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";

import { login, signup } from "@/api/accounts";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useAuth } from "@/context/AuthContext";

interface AuthPageProps {
  mode: "login" | "signup";
}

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

export function AuthPage({ mode }: AuthPageProps) {
  const { user, adminClubs, setUser } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    const firstAdmin = adminClubs[0];
    return (
      <Navigate
        to={firstAdmin ? `/c/${firstAdmin.club.slug}/sessions` : "/onboarding"}
        replace
      />
    );
  }

  const isSignup = mode === "signup";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const account = isSignup
        ? await signup({ email, password, display_name: displayName })
        : await login({ email, password });
      setUser(account);

      const firstAdmin = account.memberships.find(
        (m) => m.status === "approved" && (m.role === "owner" || m.role === "admin")
      );
      navigate(firstAdmin ? `/c/${firstAdmin.club.slug}/sessions` : "/onboarding", {
        replace: true,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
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
              {isSignup ? "Create your account" : "Welcome back"}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {isSignup
                ? "Set up your badminton club or join an existing one."
                : "Sign in to manage your club sessions and courts."}
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-xs p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {isSignup && (
              <Input
                label="Display name"
                name="display_name"
                placeholder="e.g. Alex Chen"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name"
                required
              />
            )}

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

            <Input
              label="Password"
              name="password"
              type="password"
              placeholder={isSignup ? "At least 8 characters" : "Enter your password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={isSignup ? "new-password" : "current-password"}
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
              {isSignup ? "Create account" : "Sign in"}
            </Button>
          </form>
        </div>

        <p className="text-center text-sm text-slate-500 dark:text-slate-400">
          {isSignup ? (
            <>
              Already have an account?{" "}
              <Link
                to="/login"
                className="font-medium text-brand-700 hover:text-brand-800 dark:text-brand-400 dark:hover:text-brand-300"
              >
                Sign in
              </Link>
            </>
          ) : (
            <>
              New to Wai Badminton Tracker?{" "}
              <Link
                to="/signup"
                className="font-medium text-brand-700 hover:text-brand-800 dark:text-brand-400 dark:hover:text-brand-300"
              >
                Create an account
              </Link>
            </>
          )}
        </p>
      </div>
    </main>
  );
}
