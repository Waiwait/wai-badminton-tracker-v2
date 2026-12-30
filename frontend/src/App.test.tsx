import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, vi } from "vitest";

import { ToastProvider } from "@/components/ui/Toast";
import { AuthProvider } from "@/context/AuthContext";
import { THEME_STORAGE_KEY, ThemeProvider } from "@/context/ThemeContext";
import App from "./App";

function renderApp(initialEntries: string[] = ["/"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={initialEntries}>
          <ToastProvider>
            <AuthProvider>
              <App />
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
});

describe("App routing and console shell", () => {
  it("redirects unauthenticated users to passwordless login with Google and email options", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/auth-config")) {
        return Promise.resolve(
          new Response(JSON.stringify({ google_enabled: true, email_enabled: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/"]);
    expect(await screen.findByText("Sign in to Wai Badminton")).toBeInTheDocument();
    expect(await screen.findByText("Continue with Google")).toBeInTheDocument();
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
  });

  it("supports passwordless email request and 6-digit verification code flow", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/auth-config")) {
        return Promise.resolve(
          new Response(JSON.stringify({ google_enabled: false, email_enabled: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ csrfToken: "test-csrf" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/email/request")) {
        return Promise.resolve(
          new Response(JSON.stringify({ status: "sent", expires_in_seconds: 900 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/email/verify")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 2,
              email: "player@club.com",
              display_name: "",
              email_verified: true,
              memberships: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/login"]);
    const emailInput = await screen.findByLabelText("Email address");
    fireEvent.change(emailInput, { target: { value: "player@club.com" } });
    fireEvent.click(screen.getByRole("button", { name: /send sign-in link/i }));

    const codeInput = await screen.findByLabelText("6-digit verification code");
    fireEvent.change(codeInput, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify & sign in/i }));

    expect(await screen.findByText("Your clubs")).toBeInTheDocument();
  });

  it("verifies magic link token at /auth/verify", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ csrfToken: "test-csrf" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/email/verify")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 3,
              email: "magic@club.com",
              display_name: "Magic User",
              email_verified: true,
              memberships: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/auth/verify?token=abc123"]);
    expect(await screen.findByText("Your clubs")).toBeInTheDocument();
  });

  it("renders Club Console Sessions page for an authenticated club owner", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              email: "owner@smash.com",
              display_name: "Wai",
              email_verified: true,
              memberships: [
                {
                  id: 10,
                  role: "owner",
                  status: "approved",
                  club: {
                    id: 1,
                    name: "London Smash",
                    slug: "london-smash",
                    max_courts: 4,
                    timezone: "Europe/London",
                  },
                  linked_player: null,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/memberships")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.includes("/settings")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              name: "London Smash",
              slug: "london-smash",
              max_courts: 4,
              timezone: "Europe/London",
              games_played_weight: 25,
              fairness_weight: 10,
              played_with_weight: 7,
              played_against_weight: 4,
              gender_weight: 2,
              skill_difference_weight: 3,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/sessions")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/"]);
    expect(await screen.findByText("No active session right now")).toBeInTheDocument();
    expect(screen.getAllByText("London Smash").length).toBeGreaterThan(0);
  });

  it("redirects to /login when signing out from the Club Console", async () => {
    let authenticated = true;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        if (!authenticated) {
          return Promise.resolve(
            new Response(JSON.stringify({ detail: "Unauthorized" }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            })
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              email: "owner@smash.com",
              display_name: "Wai",
              email_verified: true,
              memberships: [
                {
                  id: 10,
                  role: "owner",
                  status: "approved",
                  club: {
                    id: 1,
                    name: "London Smash",
                    slug: "london-smash",
                    max_courts: 4,
                    timezone: "Europe/London",
                  },
                  linked_player: null,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/accounts/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ csrfToken: "test-csrf" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/logout")) {
        authenticated = false;
        return Promise.resolve(
          new Response(JSON.stringify({ status: "ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/auth-config")) {
        return Promise.resolve(
          new Response(JSON.stringify({ google_enabled: true, email_enabled: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.includes("/memberships") || url.includes("/sessions")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.includes("/settings")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              name: "London Smash",
              slug: "london-smash",
              max_courts: 4,
              timezone: "Europe/London",
              games_played_weight: 25,
              fairness_weight: 10,
              played_with_weight: 7,
              played_against_weight: 4,
              gender_weight: 2,
              skill_difference_weight: 3,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/"]);
    expect(await screen.findByText("No active session right now")).toBeInTheDocument();

    const signOutButtons = screen.getAllByRole("button", { name: "Sign out" });
    fireEvent.click(signOutButtons[0]);

    expect(await screen.findByText("Sign in to Wai Badminton")).toBeInTheDocument();
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
    expect(screen.queryByText("No active session right now")).not.toBeInTheDocument();
  });

  it("redirects to /login when signing out from Onboarding even if session already expired (401)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 2,
              email: "member@smash.com",
              display_name: "Alex",
              email_verified: true,
              memberships: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/accounts/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ csrfToken: "test-csrf" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/logout")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/auth-config")) {
        return Promise.resolve(
          new Response(JSON.stringify({ google_enabled: false, email_enabled: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/onboarding"]);
    expect(await screen.findByText("Your clubs")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));

    expect(await screen.findByText("Sign in to Wai Badminton")).toBeInTheDocument();
  });

  it("renders LiveSessionPage for a shareable session link", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 })
        );
      }
      if (url.includes("/state")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              session: {
                id: 1,
                uuid: "11111111-1111-1111-1111-111111111111",
                club_slug: "london-smash",
                club_name: "London Smash",
                date: "2026-12-30",
                venue: "Main Hall",
                active: true,
                max_courts: 4,
              },
              is_admin: false,
              courts: [
                {
                  id: 10,
                  number: 1,
                  active: true,
                  match: {
                    id: 99,
                    started_at: "2026-12-30T12:00:00Z",
                    elapsed_seconds: 120,
                    team1: [
                      { id: 1, name: "Alice", gender: "F", mu: null },
                      { id: 2, name: "Bob", gender: "M", mu: null },
                    ],
                    team2: [
                      { id: 3, name: "Charlie", gender: "M", mu: null },
                      { id: 4, name: "Dana", gender: "F", mu: null },
                    ],
                  },
                },
              ],
              upcoming_matches: [],
              waiting_players: [],
              paused_players: [],
              pairs: [],
              history: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/s/11111111-1111-1111-1111-111111111111"]);
    expect(await screen.findByText("Court 1")).toBeInTheDocument();
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.queryByText("Finish & Score")).not.toBeInTheDocument();
  });

  it("renders SessionSummaryPage leaderboard", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 })
        );
      }
      if (url.includes("/summary")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              session: {
                id: 1,
                uuid: "11111111-1111-1111-1111-111111111111",
                club_slug: "london-smash",
                club_name: "London Smash",
                date: "2026-12-30",
                venue: "Main Hall",
                active: false,
                max_courts: 4,
              },
              leaderboard: [
                {
                  rank: 1,
                  player_id: 1,
                  name: "Alice",
                  gender: "F",
                  games: 3,
                  wins: 3,
                  losses: 0,
                  win_rate: 100,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/s/11111111-1111-1111-1111-111111111111/summary"]);
    expect(await screen.findByText("London Smash · Summary")).toBeInTheDocument();
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("100%")).toBeInTheDocument();
  });
});

describe("Theme (dark mode default)", () => {
  function mockUnauthenticatedLoginFetch() {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/accounts/auth-config")) {
        return Promise.resolve(
          new Response(JSON.stringify({ google_enabled: true, email_enabled: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
  }

  it("enables dark mode by default and allows toggling to light mode", async () => {
    mockUnauthenticatedLoginFetch();

    renderApp(["/login"]);
    expect(await screen.findByText("Sign in to Wai Badminton")).toBeInTheDocument();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    const toLightBtn = screen.getByRole("button", { name: "Switch to light mode" });
    fireEvent.click(toLightBtn);

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

    const toDarkBtn = screen.getByRole("button", { name: "Switch to dark mode" });
    fireEvent.click(toDarkBtn);

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("restores light mode when explicitly saved in localStorage", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    mockUnauthenticatedLoginFetch();

    renderApp(["/login"]);
    expect(await screen.findByText("Sign in to Wai Badminton")).toBeInTheDocument();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(screen.getByRole("button", { name: "Switch to dark mode" })).toBeInTheDocument();
  });
});
