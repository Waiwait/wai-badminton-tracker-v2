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
    expect(await screen.findByText("Sign in to WBT")).toBeInTheDocument();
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
              is_superuser: false,
              can_create_clubs: true,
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
              is_superuser: false,
              can_create_clubs: true,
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

    expect(await screen.findByText("Sign in to WBT")).toBeInTheDocument();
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
              is_superuser: false,
              can_create_clubs: false,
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

    expect(await screen.findByText("Sign in to WBT")).toBeInTheDocument();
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
    expect(await screen.findByText("Sign in to WBT")).toBeInTheDocument();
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
    expect(await screen.findByText("Sign in to WBT")).toBeInTheDocument();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(screen.getByRole("button", { name: "Switch to dark mode" })).toBeInTheDocument();
  });
});

describe("Global Admin Panel and club creation gating", () => {
  it("hides club creation form and blocks /superadmin for regular users", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 2,
              email: "regular@example.com",
              display_name: "Regular Player",
              email_verified: false,
              is_superuser: false,
              can_create_clubs: false,
              memberships: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const { unmount } = renderApp(["/onboarding"]);
    expect(await screen.findByText("Club creation is restricted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create club/i })).not.toBeInTheDocument();
    expect(screen.getByText("Join an existing club")).toBeInTheDocument();
    unmount();

    renderApp(["/superadmin"]);
    expect(await screen.findByText("Superadmin access required")).toBeInTheDocument();
  });

  it("shows the Create club form on /onboarding for granted club creators", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 3,
              email: "creator@example.com",
              display_name: "Club Creator",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: true,
              memberships: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/onboarding"]);
    expect(await screen.findByText("Create a new club")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create club/i })).toBeInTheDocument();
  });

  it("allows superadmins to grant club creator permissions and inspect clubs in Global Admin", async () => {
    let userState = [
      {
        id: 1,
        email: "boss@example.com",
        display_name: "Platform Boss",
        email_verified: true,
        is_active: true,
        is_superuser: true,
        can_create_clubs: true,
        date_joined: "2026-12-01T10:00:00Z",
        last_login: null,
        clubs: [],
      },
      {
        id: 2,
        email: "alice@example.com",
        display_name: "Alice",
        email_verified: false,
        is_active: true,
        is_superuser: false,
        can_create_clubs: false,
        date_joined: "2026-12-15T10:00:00Z",
        last_login: null,
        clubs: [],
      },
    ];

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              email: "boss@example.com",
              display_name: "Platform Boss",
              email_verified: true,
              is_superuser: true,
              can_create_clubs: true,
              memberships: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/accounts/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ csrfToken: "test-token" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.includes("/api/accounts/admin/users") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: userState,
              total: userState.length,
              total_users: userState.length,
              club_creator_count: userState.filter((u) => u.can_create_clubs).length,
              superadmin_count: userState.filter((u) => u.is_superuser).length,
              page: 1,
              page_size: 25,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.endsWith("/api/accounts/admin/users/2") && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { can_create_clubs?: boolean };
        userState = userState.map((u) =>
          u.id === 2
            ? { ...u, can_create_clubs: body.can_create_clubs ?? u.can_create_clubs }
            : u
        );
        return Promise.resolve(
          new Response(JSON.stringify(userState[1]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.includes("/api/accounts/admin/clubs")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 10,
                  name: "London Smash",
                  slug: "london-smash",
                  max_courts: 4,
                  timezone: "Europe/London",
                  created_at: "2026-12-10T10:00:00Z",
                  member_count: 8,
                  player_count: 14,
                  session_count: 3,
                  owners: ["boss@example.com"],
                },
              ],
              total: 1,
              page: 1,
              page_size: 25,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/"]);
    expect(await screen.findByText("Platform administration")).toBeInTheDocument();
    expect(await screen.findByText("Alice")).toBeInTheDocument();

    const grantBtn = screen.getByRole("button", { name: /Grant club creator/i });
    fireEvent.click(grantBtn);

    expect(await screen.findByRole("button", { name: /Revoke club creator/i })).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/accounts/admin/users/2",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ can_create_clubs: true }),
      })
    );

    // Switch to Clubs tab
    fireEvent.click(screen.getByRole("tab", { name: /Clubs/i }));
    expect(await screen.findByText("London Smash")).toBeInTheDocument();
    expect(screen.getByText("/c/london-smash")).toBeInTheDocument();
  });
});

describe("Roster player JSON import", () => {
  it("imports v1-exported JSON from the RosterPage modal", async () => {
    let importRequestBody: unknown = null;

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              email: "owner@smash.com",
              display_name: "Wai",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: true,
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
      if (url.includes("/memberships")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/settings")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              name: "London Smash",
              slug: "london-smash",
              max_courts: 4,
              timezone: "Europe/London",
              venues: ["Main Hall"],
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
      if (url.endsWith("/api/tracker/clubs/london-smash/players")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/players/import")) {
        importRequestBody = init?.body ? JSON.parse(String(init.body)) : null;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              created: 2,
              updated: 0,
              skipped: 0,
              errors: [],
              players: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/settings"]);
    const openBtn = await screen.findByRole("button", { name: /import json/i });
    fireEvent.click(openBtn);

    const textarea = await screen.findByLabelText(/or paste json/i);
    fireEvent.change(textarea, {
      target: {
        value: JSON.stringify({
          version: 1,
          source: "wai-badminton-tracker-v1",
          players: [
            { name: "Alice", gender: "F", mu: "28.50", sigma: "3.25" },
            { name: "Bob", gender: "M", mu: "24.00", sigma: "4.00" },
          ],
        }),
      },
    });

    expect(await screen.findByText("Ready to import 2 players")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import \(2\)/i }));

    expect(await screen.findByText(/import complete: 2 added/i)).toBeInTheDocument();
    expect(importRequestBody).toEqual({
      on_duplicate: "skip",
      players: [
        { name: "Alice", gender: "F", mu: "28.50", sigma: "3.25" },
        { name: "Bob", gender: "M", mu: "24.00", sigma: "4.00" },
      ],
    });
  });
});

describe("Session member sign-up and upcoming/past filtering", () => {
  it("allows an approved club member to view upcoming & past sessions, sign up onto the roster, and cancel sign-up", async () => {
    let signedUp = false;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 20,
              email: "alice@smash.com",
              display_name: "Alice",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: false,
              memberships: [
                {
                  id: 99,
                  role: "member",
                  status: "approved",
                  club: {
                    id: 1,
                    name: "London Smash",
                    slug: "london-smash",
                    max_courts: 4,
                    timezone: "Europe/London",
                    session_signups_enabled: true,
                    payments_enabled: false,
                    monzo_payments_enabled: false,
                  },
                  linked_player: { id: 7, name: "Alice", verified: true },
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

      const fridaySession = {
        id: 50,
        uuid: "22222222-2222-2222-2222-222222222222",
        club_slug: "london-smash",
        club_name: "London Smash",
        date: "2027-01-01",
        start_time: "19:00:00",
        venue: "Friday Hall",
        active: false,
        status: "upcoming",
        signup_open: true,
        session_signups_enabled: true,
        payments_enabled: false,
        club_payments_enabled: false,
        max_players: 16,
        max_courts: 4,
        player_count: signedUp ? 2 : 1,
        is_signed_up: signedUp,
        signed_up_players: signedUp
          ? [
              { player_id: 7, name: "Alice", gender: "F" },
              { player_id: 8, name: "Bob", gender: "M" },
            ]
          : [{ player_id: 8, name: "Bob", gender: "M" }],
      };

      const pastSession = {
        id: 40,
        uuid: "33333333-3333-3333-3333-333333333333",
        club_slug: "london-smash",
        club_name: "London Smash",
        date: "2026-12-20",
        start_time: null,
        venue: "Last Week Hall",
        active: false,
        status: "past",
        signup_open: true,
        session_signups_enabled: true,
        payments_enabled: false,
        club_payments_enabled: false,
        max_players: null,
        max_courts: 4,
        player_count: 8,
        is_signed_up: true,
        signed_up_players: [],
      };

      if (url.includes("/api/tracker/clubs/london-smash/sessions") && url.includes("scope=upcoming")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [fridaySession],
              total: 1,
              page: 1,
              page_size: 10,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }

      if (url.includes("/api/tracker/clubs/london-smash/sessions") && url.includes("scope=past")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [pastSession],
              total: 1,
              page: 1,
              page_size: 10,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }

      if (url.endsWith("/api/tracker/sessions/22222222-2222-2222-2222-222222222222/signup")) {
        if (method === "POST") {
          signedUp = true;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ...fridaySession,
                is_signed_up: true,
                player_count: 2,
                signed_up_players: [
                  { player_id: 7, name: "Alice", gender: "F" },
                  { player_id: 8, name: "Bob", gender: "M" },
                ],
              }),
              { status: 201, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (method === "DELETE") {
          signedUp = false;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ...fridaySession,
                is_signed_up: false,
                player_count: 1,
                signed_up_players: [{ player_id: 8, name: "Bob", gender: "M" }],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
      }

      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const { unmount } = renderApp(["/"]);

    // Regular approved member lands directly on club sessions page
    expect(await screen.findByText("Friday Hall")).toBeInTheDocument();
    // Interactive sign-ups box is collapsed by default; clicking expands the sign-ups list
    expect(screen.queryByText("Bob")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /toggle sign-ups \(1\/16\)/i }));
    expect(screen.getByText("Bob")).toBeInTheDocument();
    // Admin-only actions and Settings link are hidden, while Members and Player tabs are visible to members
    expect(screen.queryByRole("button", { name: /schedule session/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /settings/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /members/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole("link", { name: /player/i }).length).toBeGreaterThanOrEqual(1);

    // Sign up for Friday session
    fireEvent.click(screen.getByRole("button", { name: /^sign up$/i }));
    expect(await screen.findByRole("button", { name: /cancel sign-up/i })).toBeInTheDocument();
    expect(screen.getByText("2 / 16 signed up")).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/tracker/sessions/22222222-2222-2222-2222-222222222222/signup",
      expect.objectContaining({ method: "POST" })
    );

    // Cancel sign-up
    fireEvent.click(screen.getByRole("button", { name: /cancel sign-up/i }));
    expect(await screen.findByRole("button", { name: /^sign up$/i })).toBeInTheDocument();
    expect(screen.getByText("1 / 16 signed up")).toBeInTheDocument();

    // Switch filter tab to Past sessions
    fireEvent.click(screen.getByRole("tab", { name: "Past" }));
    expect(await screen.findByText("Last Week Hall")).toBeInTheDocument();
    expect(screen.queryByText("Friday Hall")).not.toBeInTheDocument();

    unmount();

    // Regular member visiting an admin-only route sees access guard
    renderApp(["/c/london-smash/settings"]);
    expect(await screen.findByText("Club admin access required")).toBeInTheDocument();
  });

  it("allows a club admin to schedule an upcoming Friday session open for sign-ups", async () => {
    let createdPayload: unknown = null;
    const sessionsStore: unknown[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              email: "owner@smash.com",
              display_name: "Wai",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: true,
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
                    session_signups_enabled: true,
                    payments_enabled: false,
                    monzo_payments_enabled: false,
                  },
                  linked_player: { id: 1, name: "Wai", verified: true },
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
              session_signups_enabled: true,
              payments_enabled: false,
              monzo_payments_enabled: false,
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
      if (url.includes("/api/tracker/clubs/london-smash/sessions") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: sessionsStore,
              total: sessionsStore.length,
              page: 1,
              page_size: 10,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/sessions") && method === "POST") {
        createdPayload = JSON.parse(String(init?.body ?? "{}"));
        const created = {
          id: 77,
          uuid: "44444444-4444-4444-4444-444444444444",
          club_slug: "london-smash",
          club_name: "London Smash",
          date: "2027-01-01",
          start_time: "19:30:00",
          venue: "Friday Sports Centre",
          active: false,
          status: "upcoming",
          signup_open: true,
          session_signups_enabled: true,
          payments_enabled: false,
          club_payments_enabled: false,
          max_players: 20,
          max_courts: 4,
          player_count: 0,
          is_signed_up: false,
          signed_up_players: [],
        };
        sessionsStore.push(created);
        return Promise.resolve(
          new Response(JSON.stringify(created), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/sessions"]);
    expect(await screen.findByText("No active session right now")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^schedule session$/i }));
    fireEvent.change(await screen.findByLabelText("New location name"), {
      target: { value: "Friday Sports Centre" },
    });
    fireEvent.change(screen.getByLabelText("Session date"), {
      target: { value: "2027-01-01" },
    });
    fireEvent.change(screen.getByLabelText("Start time (optional)"), {
      target: { value: "19:30" },
    });
    fireEvent.change(screen.getByLabelText("Max sign-ups (optional)"), {
      target: { value: "20" },
    });

    const submitButtons = screen.getAllByRole("button", { name: /^schedule session$/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]);

    expect(await screen.findByText("Friday Sports Centre")).toBeInTheDocument();
    expect(createdPayload).toEqual({
      venue: "Friday Sports Centre",
      session_date: "2027-01-01",
      start_time: "19:30:00",
      duration_minutes: 120,
      court_count: 4,
      active: false,
      signup_open: true,
      max_players: 20,
      initial_courts: 4,
      save_venue: true,
    });
  });

  it("displays descriptive court count and formatted time range (e.g. 12 - 2pm) on sessions", async () => {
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
              is_superuser: false,
              can_create_clubs: true,
              memberships: [
                {
                  id: 10,
                  club: {
                    id: 1,
                    name: "London Smash",
                    slug: "london-smash",
                    max_courts: 4,
                    timezone: "Europe/London",
                    session_signups_enabled: true,
                  },
                  role: "owner",
                  status: "approved",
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
          new Response(
            JSON.stringify({
              items: [],
              total: 0,
              page: 1,
              page_size: 25,
              total_pages: 1,
              has_next: false,
              has_previous: false,
              pending_count: 0,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }

      if (url.endsWith("/api/tracker/clubs/london-smash/settings")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              name: "London Smash",
              slug: "london-smash",
              max_courts: 4,
              timezone: "Europe/London",
              venues: ["Main Hall"],
              games_played_weight: 20,
              fairness_weight: 5,
              played_with_weight: 5,
              played_against_weight: 5,
              gender_weight: 5,
              skill_difference_weight: 2,
              session_signups_enabled: true,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }

      if (url.includes("/api/tracker/clubs/london-smash/sessions")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 301,
                  uuid: "33333333-3333-3333-3333-333333333333",
                  club_slug: "london-smash",
                  club_name: "London Smash",
                  date: "2027-01-03",
                  start_time: "12:00:00",
                  duration_minutes: 120,
                  court_count: 3,
                  venue: "Sunday Hall",
                  active: true,
                  status: "live",
                  signup_open: true,
                  max_players: 16,
                  session_signups_enabled: true,
                  max_courts: 4,
                  player_count: 0,
                  match_count: 0,
                  is_signed_up: false,
                  signed_up_players: [],
                },
              ],
              total: 1,
              page: 1,
              page_size: 10,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }

      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/sessions"]);

    expect(await screen.findByText("Sunday Hall")).toBeInTheDocument();
    expect(screen.getByText("12 - 2pm")).toBeInTheDocument();
    expect(screen.getByText("3 courts")).toBeInTheDocument();
    expect(screen.queryByText(/up to 4 courts/i)).not.toBeInTheDocument();
  });

  it("allows non-admin members to view all club players in Members without ratings or admin actions", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 2,
              email: "alice@smash.com",
              display_name: "Alice",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: false,
              memberships: [
                {
                  id: 20,
                  club: {
                    id: 1,
                    name: "London Smash",
                    slug: "london-smash",
                    max_courts: 4,
                    timezone: "Europe/London",
                    session_signups_enabled: true,
                  },
                  role: "member",
                  status: "approved",
                  linked_player: { id: 101, name: "Alice", gender: "F" },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }

      if (url.includes("/api/tracker/clubs/london-smash/players")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 101,
                  name: "Alice",
                  gender: "F",
                  mu: null,
                  sigma: null,
                  skill_tier: "black",
                  account_id: null,
                  verified: false,
                },
                {
                  id: 102,
                  name: "Bob",
                  gender: "M",
                  mu: null,
                  sigma: null,
                  skill_tier: "blue",
                  account_id: null,
                  verified: false,
                },
              ],
              total: 2,
              page: 1,
              page_size: 25,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }

      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/members"]);

    expect(await screen.findByText("Bob")).toBeInTheDocument();
    expect(screen.getAllByText("Alice").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Women").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Men").length).toBeGreaterThanOrEqual(1);

    // Non-admins should not see rating numbers, Add player, tabs, or edit/delete actions
    expect(screen.queryByText(/rating μ/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add player/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /club accounts/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit alice/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete alice/i })).not.toBeInTheDocument();
    expect(
      fetchSpy.mock.calls.some(([input]) =>
        (typeof input === "string" ? input : input.toString()).includes("/memberships")
      )
    ).toBe(false);
  });
});

describe("Roster maintenance actions (reset sigma & remove inactive)", () => {
  const ownerAccount = {
    id: 1,
    email: "owner@smash.com",
    display_name: "Wai",
    email_verified: true,
    is_superuser: false,
    can_create_clubs: true,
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
  };

  const mockClubSettings = {
    id: 1,
    name: "London Smash",
    slug: "london-smash",
    max_courts: 4,
    timezone: "Europe/London",
    venues: ["Main Hall"],
    games_played_weight: 25,
    fairness_weight: 10,
    played_with_weight: 7,
    played_against_weight: 4,
    gender_weight: 2,
    skill_difference_weight: 3,
  };

  it("resets variance (sigma) to 4.00 for all club players from SettingsPage", async () => {
    let resetPayload: unknown = null;
    let playersState = [
      { id: 1, name: "Alice", gender: "F", mu: "31.50", sigma: "2.10", account_id: null, verified: false },
      { id: 2, name: "Bob", gender: "M", mu: "24.00", sigma: "4.00", account_id: null, verified: false },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify(ownerAccount), {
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
      if (url.includes("/memberships")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/settings")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...mockClubSettings,
              player_count: playersState.length,
              players_needing_sigma_reset: playersState.filter((p) => Number(p.sigma) !== 4).length,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.includes("/api/tracker/clubs/london-smash/players") && !url.includes("reset-sigma")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: playersState,
              total: playersState.length,
              page: 1,
              page_size: 50,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/players/reset-sigma")) {
        resetPayload = init?.body ? JSON.parse(String(init.body)) : null;
        playersState = playersState.map((p) => ({ ...p, sigma: "4.00" }));
        return Promise.resolve(
          new Response(
            JSON.stringify({ updated_count: 1, total_players: 2, sigma: "4.00" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/settings"]);
    const resetBtn = await screen.findByRole("button", { name: /reset σ to 4/i });
    expect(resetBtn).not.toBeDisabled();

    fireEvent.click(resetBtn);
    expect(
      await screen.findByText(/1 of 2 players will have σ reset to 4\.00/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /reset σ to 4\.00/i }));

    expect(await screen.findByText(/reset σ to 4\.00 for 1 player/i)).toBeInTheDocument();
    expect(resetPayload).toEqual({ sigma: "4.00" });
  });

  it("previews inactive members, allows unchecking exceptions, and removes selected players from SettingsPage", async () => {
    let removePayload: unknown = null;
    let playersState = [
      { id: 1, name: "Active Player", gender: "M", mu: "25.00", sigma: "3.00", account_id: null, verified: false },
      { id: 2, name: "Old Member", gender: "F", mu: "27.00", sigma: "2.50", account_id: 22, verified: true },
      { id: 3, name: "Injured Regular", gender: "M", mu: "29.00", sigma: "2.80", account_id: null, verified: false },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify(ownerAccount), {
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
      if (url.includes("/memberships")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [],
              total: 0,
              pending_count: 0,
              page: 1,
              page_size: 50,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/settings")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...mockClubSettings,
              player_count: playersState.length,
              players_needing_sigma_reset: playersState.length,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/players")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: playersState,
              total: playersState.length,
              page: 1,
              page_size: 50,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.includes("/api/tracker/clubs/london-smash/players/inactive")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              months: 6,
              cutoff_date: "2026-06-30",
              players: [
                {
                  id: 2,
                  name: "Old Member",
                  gender: "F",
                  mu: "27.00",
                  sigma: "2.50",
                  last_attended: "2026-05-01",
                  created_at: "2025-10-01T10:00:00Z",
                  linked_account_email: "old@member.com",
                  membership_role: "member",
                  will_remove_membership: true,
                },
                {
                  id: 3,
                  name: "Injured Regular",
                  gender: "M",
                  mu: "29.00",
                  sigma: "2.80",
                  last_attended: null,
                  created_at: "2025-11-15T10:00:00Z",
                  linked_account_email: null,
                  membership_role: null,
                  will_remove_membership: false,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/players/remove-inactive")) {
        removePayload = init?.body ? JSON.parse(String(init.body)) : null;
        playersState = playersState.filter((p) => p.id !== 2);
        return Promise.resolve(
          new Response(
            JSON.stringify({
              months: 6,
              cutoff_date: "2026-06-30",
              removed_players: 1,
              removed_memberships: 1,
              removed_player_names: ["Old Member"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/settings"]);
    const removeBtn = await screen.findByRole("button", { name: /remove inactive/i });
    expect(removeBtn).not.toBeDisabled();

    fireEvent.click(removeBtn);
    expect(await screen.findByText(/removes membership/i)).toBeInTheDocument();
    expect(screen.getByText(/last attended: 2026-05-01/i)).toBeInTheDocument();
    expect(screen.getByText(/never attended · added 2025-11-15/i)).toBeInTheDocument();

    // Uncheck Injured Regular so only Old Member is removed
    const dialog = screen.getByRole("dialog");
    const checkboxes = dialog.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[1]);

    fireEvent.click(screen.getByRole("button", { name: /remove 1 player/i }));

    expect(
      await screen.findByText(/removed 1 inactive player and 1 club membership/i)
    ).toBeInTheDocument();
    expect(removePayload).toEqual({ months: 6, player_ids: [2] });
  });
});

describe("Session location dropdown, delete session, and club venue settings", () => {
  const clubOwnerMe = {
    id: 1,
    email: "owner@smash.com",
    display_name: "Wai",
    email_verified: true,
    is_superuser: false,
    can_create_clubs: true,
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
  };

  it("lets admins pick a saved location or add a custom location from the dropdown when starting a session", async () => {
    const createRequests: unknown[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify(clubOwnerMe), {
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
              venues: ["Main Hall", "Westway Sports Centre"],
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
      if (url.includes("/api/tracker/clubs/london-smash/sessions") && method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/sessions") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { venue: string };
        createRequests.push(body);
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 50,
              uuid: "22222222-2222-2222-2222-222222222222",
              club_slug: "london-smash",
              club_name: "London Smash",
              date: "2026-12-30",
              venue: body.venue,
              active: true,
              max_courts: 4,
              player_count: 0,
              match_count: 0,
            }),
            { status: 201, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/state")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              session: {
                id: 50,
                uuid: "22222222-2222-2222-2222-222222222222",
                club_slug: "london-smash",
                club_name: "London Smash",
                date: "2026-12-30",
                venue: "Swiss Cottage Leisure Centre",
                active: true,
                max_courts: 4,
              },
              is_admin: true,
              courts: [],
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

    renderApp(["/c/london-smash/sessions"]);
    expect(await screen.findByText("No active session right now")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^start session$/i }));

    const select = await screen.findByLabelText("Location");
    expect(screen.getByRole("option", { name: "Main Hall" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Westway Sports Centre" })).toBeInTheDocument();

    // Select custom location and verify save_venue defaults to true
    fireEvent.change(select, { target: { value: "__custom__" } });
    const customInput = await screen.findByLabelText("New location name");
    fireEvent.change(customInput, { target: { value: "Swiss Cottage Leisure Centre" } });

    const submitButtons = screen.getAllByRole("button", { name: /^start session$/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]);

    expect(await screen.findByText(/Swiss Cottage Leisure Centre/)).toBeInTheDocument();
    expect(createRequests).toHaveLength(1);
    expect(createRequests[0]).toEqual(
      expect.objectContaining({
        venue: "Swiss Cottage Leisure Centre",
        save_venue: true,
      })
    );
  });

  it("confirms and deletes a session from the Sessions page", async () => {
    let sessionsState = [
      {
        id: 1,
        uuid: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        club_slug: "london-smash",
        club_name: "London Smash",
        date: "2026-12-28",
        venue: "Westway Sports Centre",
        active: false,
        max_courts: 4,
        player_count: 8,
        match_count: 6,
      },
    ];

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify(clubOwnerMe), {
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
              venues: ["Main Hall", "Westway Sports Centre"],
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
      if (url.includes("/api/tracker/clubs/london-smash/sessions") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: sessionsState,
              total: sessionsState.length,
              page: 1,
              page_size: 10,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (
        url.endsWith(
          "/api/tracker/clubs/london-smash/sessions/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
        ) &&
        method === "DELETE"
      ) {
        sessionsState = [];
        return Promise.resolve(
          new Response(JSON.stringify({ status: "ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/sessions"]);
    fireEvent.click(await screen.findByRole("tab", { name: "Past" }));
    expect(await screen.findByText("Westway Sports Centre")).toBeInTheDocument();
    expect(screen.getByText("8 sign-ups")).toBeInTheDocument();
    expect(screen.getByText("6 matches")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Delete Westway Sports Centre (2026-12-28)" })
    );

    expect(
      await screen.findByText(/permanently removes the session and cannot be undone/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^delete session$/i }));

    expect(
      await screen.findByText("Completed sessions will appear here with their leaderboards.")
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/tracker/clubs/london-smash/sessions/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("lets admins add, promote, remove, and save session locations in Club Settings", async () => {
    let savedPatchBody: unknown = null;

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(JSON.stringify(clubOwnerMe), {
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
      if (url.includes("/memberships") || url.endsWith("/api/tracker/clubs/london-smash/players")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/settings") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              name: "London Smash",
              slug: "london-smash",
              max_courts: 4,
              timezone: "Europe/London",
              venues: ["Main Hall"],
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
      if (url.endsWith("/api/tracker/clubs/london-smash/settings") && method === "PATCH") {
        savedPatchBody = JSON.parse(String(init?.body ?? "{}"));
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              slug: "london-smash",
              ...(savedPatchBody as Record<string, unknown>),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/settings"]);
    expect(await screen.findByText("Session locations")).toBeInTheDocument();
    expect(screen.getByText("Main Hall")).toBeInTheDocument();

    const addInput = screen.getByLabelText("Add session location");
    fireEvent.change(addInput, { target: { value: "Sobell Leisure Centre" } });
    fireEvent.click(screen.getByRole("button", { name: /add location/i }));

    expect(screen.getByText("Sobell Leisure Centre")).toBeInTheDocument();

    // Promote Sobell Leisure Centre to default
    fireEvent.click(
      screen.getByRole("button", { name: "Set Sobell Leisure Centre as default location" })
    );

    // Save changes
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText("Club settings saved")).toBeInTheDocument();
    expect(savedPatchBody).toEqual(
      expect.objectContaining({
        venues: ["Sobell Leisure Centre", "Main Hall"],
      })
    );
  });
});

describe("Monzo.me session payments and webhook settings", () => {
  it("allows enabling cascading sign-ups, payments, and Monzo.me in Club Settings and registering a webhook", async () => {
    let savedPatch: Record<string, unknown> | null = null;
    let registerBody: Record<string, unknown> | null = null;
    let settingsState: Record<string, unknown> = {
      id: 1,
      name: "London Smash",
      slug: "london-smash",
      max_courts: 4,
      timezone: "Europe/London",
      venues: ["Main Hall"],
      games_played_weight: 25,
      fairness_weight: 10,
      played_with_weight: 7,
      played_against_weight: 4,
      gender_weight: 2,
      skill_difference_weight: 3,
      session_signups_enabled: false,
      payments_enabled: false,
      monzo_payments_enabled: false,
      monzo_username: "",
      default_session_price: null,
      monzo_webhook_url: null,
      monzo_account_id: "",
      monzo_webhook_id: "",
      monzo_last_webhook_at: null,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              email: "owner@smash.com",
              display_name: "Wai",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: true,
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
                    session_signups_enabled: Boolean(settingsState.session_signups_enabled),
                    payments_enabled: Boolean(settingsState.payments_enabled),
                    monzo_payments_enabled: Boolean(settingsState.monzo_payments_enabled),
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
      if (url.includes("/memberships") || url.endsWith("/api/tracker/clubs/london-smash/players")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/settings") && method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify(settingsState), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/settings") && method === "PATCH") {
        savedPatch = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        settingsState = {
          ...settingsState,
          ...savedPatch,
          monzo_webhook_url:
            "https://tracker.example.com/api/tracker/clubs/london-smash/webhooks/monzo/secret123",
        };
        return Promise.resolve(
          new Response(JSON.stringify(settingsState), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (
        url.endsWith("/api/tracker/clubs/london-smash/monzo/register-webhook") &&
        method === "POST"
      ) {
        registerBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        settingsState = {
          ...settingsState,
          monzo_account_id: "acc_000012345678",
          monzo_webhook_id: "webhook_0000abc",
        };
        return Promise.resolve(
          new Response(
            JSON.stringify({
              webhook_id: "webhook_0000abc",
              account_id: "acc_000012345678",
              webhook_url:
                "https://tracker.example.com/api/tracker/clubs/london-smash/webhooks/monzo/secret123",
              already_registered: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/settings"]);
    expect(await screen.findByText("Sign-ups & payments")).toBeInTheDocument();

    // Payments nav link is hidden while payments_enabled is off
    expect(screen.queryByRole("link", { name: /^payments$/i })).not.toBeInTheDocument();

    // Payments toggle is disabled until sign-ups is enabled
    const paymentsCheckbox = screen.getByLabelText("Enable payments") as HTMLInputElement;
    expect(paymentsCheckbox).toBeDisabled();

    fireEvent.click(screen.getByLabelText("Enable sign-ups"));
    expect(paymentsCheckbox).not.toBeDisabled();
    fireEvent.click(paymentsCheckbox);
    fireEvent.change(screen.getByLabelText("Default session price (£ GBP)"), {
      target: { value: "8.50" },
    });
    fireEvent.click(screen.getByLabelText("Enable Monzo payments"));
    fireEvent.change(screen.getByLabelText("Monzo.me username"), {
      target: { value: "londonsmash" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(
      await screen.findByText(
        "https://tracker.example.com/api/tracker/clubs/london-smash/webhooks/monzo/secret123"
      )
    ).toBeInTheDocument();
    expect(savedPatch).toEqual(
      expect.objectContaining({
        session_signups_enabled: true,
        payments_enabled: true,
        monzo_payments_enabled: true,
        monzo_username: "londonsmash",
        default_session_price: "8.50",
      })
    );

    // Optionally register webhook via Monzo Developer API
    fireEvent.change(screen.getByLabelText("One-time Monzo access token"), {
      target: { value: "temp-monzo-token" },
    });
    fireEvent.click(screen.getByRole("button", { name: /register webhook with monzo/i }));

    expect(await screen.findByText("Webhook connected")).toBeInTheDocument();
    expect(registerBody).toEqual(
      expect.objectContaining({
        access_token: "temp-monzo-token",
      })
    );
  });

  it("pre-fills default session price, opens payment popup on signup, and updates to paid state", async () => {
    let createdPayload: Record<string, unknown> | null = null;
    let isSignedUp = false;
    let isPaid = false;

    const makeSession = () => ({
      id: 42,
      uuid: "42424242-4242-4242-4242-424242424242",
      club_slug: "london-smash",
      club_name: "London Smash",
      date: "2026-12-31",
      start_time: "19:00:00",
      venue: "Main Hall",
      active: false,
      status: "upcoming",
      signup_open: true,
      session_signups_enabled: true,
      payments_enabled: true,
      club_payments_enabled: true,
      max_players: 16,
      price: "8.50",
      monzo_payments_enabled: true,
      monzo_webhook_connected: true,
      max_courts: 4,
      player_count: isSignedUp ? 1 : 0,
      match_count: 0,
      is_signed_up: isSignedUp,
      viewer_payment: isSignedUp
        ? {
            player_session_id: 901,
            amount: "8.50",
            currency: "GBP",
            status: isPaid ? "paid" : "pending",
            payment_reference: "BMT-S42P7-ALICE",
            monzo_me_url: isPaid ? null : "https://monzo.me/londonsmash/8.50?d=BMT-S42P7-ALICE",
            payment_method: isPaid ? "manual" : "",
            paid_at: isPaid ? "2026-12-30T20:00:00Z" : null,
          }
        : null,
      signed_up_players: isSignedUp
        ? [
            {
              player_id: 7,
              name: "Alice",
              gender: "F",
              player_session_id: 901,
              paid: isPaid,
              payment_method: isPaid ? "manual" : "",
            },
          ]
        : [],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              email: "alice@smash.com",
              display_name: "Alice",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: true,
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
                    session_signups_enabled: true,
                    payments_enabled: true,
                    monzo_payments_enabled: true,
                  },
                  linked_player: { id: 7, name: "Alice", verified: true },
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
      if (url.includes("/memberships")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/settings")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              name: "London Smash",
              slug: "london-smash",
              max_courts: 4,
              timezone: "Europe/London",
              venues: ["Main Hall"],
              games_played_weight: 25,
              fairness_weight: 10,
              played_with_weight: 7,
              played_against_weight: 4,
              gender_weight: 2,
              skill_difference_weight: 3,
              session_signups_enabled: true,
              payments_enabled: true,
              monzo_payments_enabled: true,
              monzo_username: "londonsmash",
              default_session_price: "8.50",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/tracker/clubs/london-smash/sessions") && method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [makeSession()],
              total: 1,
              page: 1,
              page_size: 10,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/sessions") && method === "POST") {
        createdPayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return Promise.resolve(
          new Response(JSON.stringify(makeSession()), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (
        url.endsWith("/api/tracker/sessions/42424242-4242-4242-4242-424242424242/signup") &&
        method === "POST"
      ) {
        isSignedUp = true;
        return Promise.resolve(
          new Response(JSON.stringify(makeSession()), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/sessions"]);
    expect(await screen.findByText("£8.50")).toBeInTheDocument();
    // Top-level nav now shows Members & Player (Payments lives inside Members)
    expect(screen.getAllByRole("link", { name: /members/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole("link", { name: /player/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole("link", { name: /payments/i })).not.toBeInTheDocument();

    // Opening Schedule session pre-fills default price £8.50
    fireEvent.click(screen.getByRole("button", { name: /schedule session/i }));
    const priceInput = (await screen.findByLabelText("Session price (£ GBP)")) as HTMLInputElement;
    expect(priceInput.value).toBe("8.50");
    fireEvent.submit(priceInput.closest("form")!);
    expect(await screen.findByText("Upcoming session scheduled")).toBeInTheDocument();
    expect(createdPayload).toEqual(expect.objectContaining({ price: "8.50" }));

    // Member signs up -> immediately opens payment popup modal without needing page refresh
    fireEvent.click(screen.getByRole("button", { name: /^sign up$/i }));
    expect(await screen.findByText("You're signed up — pay via Monzo.me")).toBeInTheDocument();
    expect(screen.getByText("Requires payment")).toBeInTheDocument();
    expect(
      screen.getByText(/Payments may take a few moments to go through after you complete payment/i)
    ).toBeInTheDocument();
    expect(screen.getByText("BMT-S42P7-ALICE")).toBeInTheDocument();
    const monzoLinks = screen.getAllByRole("link", { name: /pay £8\.50 via monzo\.me/i });
    expect(monzoLinks.length).toBeGreaterThanOrEqual(1);
    expect(monzoLinks[0]).toHaveAttribute(
      "href",
      "https://monzo.me/londonsmash/8.50?d=BMT-S42P7-ALICE"
    );

    // Once marked paid on the payment system -> modal updates automatically on refresh
    isPaid = true;
    fireEvent.click(screen.getByRole("button", { name: /^check status$/i }));
    expect(await screen.findByText("Payment confirmed")).toBeInTheDocument();
    expect(screen.getAllByText("Paid · £8.50").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/no payment needed/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/confirmed by club admin/i)).not.toBeInTheDocument();

    // Close modal -> inline banner shows Paid cleanly without clutter and hides payment link
    fireEvent.click(screen.getByRole("button", { name: /^done$/i }));
    expect(await screen.findByText("Paid · £8.50")).toBeInTheDocument();
    expect(screen.queryByText(/no payment needed/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/confirmed by club admin/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /pay £8\.50 via monzo\.me/i })).not.toBeInTheDocument();

    // Decluttered session card: sign-up count appears once, no redundant max/spots-left copy
    expect(screen.getAllByText("1 / 16 signed up")).toHaveLength(1);
    expect(screen.queryByText(/spots \(max/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/spots? left/i)).not.toBeInTheDocument();
  });
});

describe("Copy improvements, invite-only signup, pause-only live panel, and session pagination", () => {
  it("omits passwordless wording on /login, reminds users to check spam, and guides player strength on RosterPage", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 }));
      }
      if (url.endsWith("/api/accounts/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ csrfToken: "test-csrf" }), {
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
      if (url.endsWith("/api/accounts/email/request")) {
        return Promise.resolve(
          new Response(JSON.stringify({ status: "sent" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const { unmount } = renderApp(["/login"]);
    expect(await screen.findByText("Sign in to WBT")).toBeInTheDocument();
    expect(screen.queryByText(/passwordless/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no password/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "member@club.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /send sign-in link & code/i }));

    expect(await screen.findByText(/check your spam or junk folder/i)).toBeInTheDocument();
    unmount();

    // Roster page Add Player modal shows strength scale guidance (10, 25–30, 45–50)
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
              is_superuser: false,
              can_create_clubs: true,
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
                    session_signups_enabled: false,
                    payments_enabled: false,
                    monzo_payments_enabled: false,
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
      if (url.includes("/players") || url.includes("/memberships")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/roster"]);
    fireEvent.click(await screen.findByRole("button", { name: /^add player$/i }));
    expect(await screen.findByText("10")).toBeInTheDocument();
    expect(screen.getByText("Beginner")).toBeInTheDocument();
    expect(screen.getByText("25–30")).toBeInTheDocument();
    expect(screen.getByText("Club average")).toBeInTheDocument();
    expect(screen.getByText("45–50")).toBeInTheDocument();
    expect(screen.getByText("Best player")).toBeInTheDocument();
  });

  it("handles invite-only signup on /invite/:token and sends invite_token with email request", async () => {
    let emailRequestBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 }));
      }
      if (url.endsWith("/api/accounts/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ csrfToken: "test-csrf" }), {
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
      if (url.endsWith("/api/accounts/invites/tok-east-123")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              club_name: "East Smash",
              club_slug: "east-smash",
              is_admin_club: false,
              grants_club_creator: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith("/api/accounts/email/request")) {
        emailRequestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return Promise.resolve(
          new Response(JSON.stringify({ status: "sent" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/invite/tok-east-123"]);
    expect(await screen.findByText("Join East Smash")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "newplayer@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /send sign-in link & code/i }));

    expect(await screen.findByText(/check your spam or junk folder/i)).toBeInTheDocument();
    expect(emailRequestBody).toEqual({
      email: "newplayer@example.com",
      invite_token: "tok-east-123",
    });
  });

  it("keeps pause/resume controls only on the live session dashboard (no remove button)", async () => {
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
              is_superuser: false,
              can_create_clubs: true,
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
                    session_signups_enabled: true,
                    payments_enabled: false,
                    monzo_payments_enabled: false,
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
      if (url.endsWith("/api/tracker/sessions/99999999-9999-9999-9999-999999999999/state")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              session: {
                id: 99,
                uuid: "99999999-9999-9999-9999-999999999999",
                club_slug: "london-smash",
                club_name: "London Smash",
                date: "2026-12-31",
                start_time: "19:00:00",
                venue: "Main Hall",
                active: true,
                status: "live",
                signup_open: true,
                session_signups_enabled: true,
                payments_enabled: false,
                club_payments_enabled: false,
                max_players: 18,
                max_courts: 4,
                player_count: 2,
                is_signed_up: false,
                signed_up_players: [
                  { player_id: 1, name: "Alice", gender: "F" },
                  { player_id: 2, name: "Bob", gender: "M" },
                ],
              },
              is_admin: true,
              is_club_member: true,
              has_linked_player: false,
              courts: [],
              upcoming_matches: [],
              waiting_players: [
                {
                  player_session_id: 101,
                  player_id: 1,
                  name: "Alice",
                  gender: "F",
                  mu: "25.00",
                  games_played: 1,
                  games_skipped: 0,
                  pause: false,
                },
              ],
              paused_players: [
                {
                  player_session_id: 102,
                  player_id: 2,
                  name: "Bob",
                  gender: "M",
                  mu: "25.00",
                  games_played: 0,
                  games_skipped: 0,
                  pause: true,
                },
              ],
              pairs: [],
              history: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/s/99999999-9999-9999-9999-999999999999"]);
    expect(await screen.findByRole("button", { name: "Pause Alice" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^resume$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove alice/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove bob/i })).not.toBeInTheDocument();
  });

  it("renders an interactive 18/18 expandable roster box and paginates sessions", async () => {
    const eighteenPlayers = Array.from({ length: 18 }, (_, i) => ({
      player_id: i + 1,
      name: `Player ${i + 1}`,
      gender: i % 2 === 0 ? "M" : "F",
    }));

    const page1Session = {
      id: 101,
      uuid: "11111111-1111-1111-1111-111111111111",
      club_slug: "london-smash",
      club_name: "London Smash",
      date: "2027-01-08",
      start_time: "19:00:00",
      venue: "Full Hall Page 1",
      active: false,
      status: "upcoming",
      signup_open: true,
      session_signups_enabled: true,
      payments_enabled: false,
      club_payments_enabled: false,
      max_players: 18,
      max_courts: 4,
      player_count: 18,
      is_signed_up: false,
      signed_up_players: eighteenPlayers,
    };

    const page2Session = {
      ...page1Session,
      id: 102,
      uuid: "22222222-2222-2222-2222-222222222222",
      date: "2027-01-15",
      venue: "Hall Page 2",
      player_count: 2,
      signed_up_players: eighteenPlayers.slice(0, 2),
    };

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 20,
              email: "alice@smash.com",
              display_name: "Alice",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: false,
              memberships: [
                {
                  id: 99,
                  role: "member",
                  status: "approved",
                  club: {
                    id: 1,
                    name: "London Smash",
                    slug: "london-smash",
                    max_courts: 4,
                    timezone: "Europe/London",
                    session_signups_enabled: true,
                    payments_enabled: false,
                    monzo_payments_enabled: false,
                  },
                  linked_player: { id: 1, name: "Player 1", verified: true },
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
      if (url.includes("/api/tracker/clubs/london-smash/sessions")) {
        const isPage2 = url.includes("page=2");
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [isPage2 ? page2Session : page1Session],
              total: 12,
              page: isPage2 ? 2 : 1,
              page_size: 10,
              total_pages: 2,
              has_next: !isPage2,
              has_previous: isPage2,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp(["/c/london-smash/sessions"]);
    expect(await screen.findByText("Full Hall Page 1")).toBeInTheDocument();
    expect(screen.getAllByText("18 / 18 signed up")).toHaveLength(1);
    expect(screen.getAllByText("Full")).toHaveLength(1);
    // Players stay hidden until the interactive box is clicked
    expect(screen.queryByText("Player 18")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /toggle sign-ups \(18\/18\)/i }));
    expect(screen.getByText("Player 1")).toBeInTheDocument();
    expect(screen.getByText("Player 18")).toBeInTheDocument();

    // Pagination Next -> loads Page 2
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));
    expect(await screen.findByText("Hall Page 2")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();

    // Pagination Previous -> returns to Page 1
    fireEvent.click(screen.getByRole("button", { name: /^previous$/i }));
    expect(await screen.findByText("Full Hall Page 1")).toBeInTheDocument();
  });
});

describe("Members Payments tab, Player ranking tab, and opaque skill tiers", () => {
  it("embeds Payments inside Members and renders subtle skill tier bars/diamonds without text", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 1,
              email: "owner@smash.com",
              display_name: "Owner",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: true,
              memberships: [
                {
                  id: 1,
                  role: "owner",
                  status: "approved",
                  club: {
                    id: 1,
                    name: "London Smash",
                    slug: "london-smash",
                    max_courts: 4,
                    timezone: "Europe/London",
                    session_signups_enabled: true,
                    payments_enabled: true,
                    monzo_payments_enabled: false,
                  },
                  linked_player: { id: 10, name: "Ace", verified: true },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/memberships")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [],
              total: 0,
              pending_count: 0,
              page: 1,
              page_size: 25,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          )
        );
      }
      if (url.includes("/players")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 10,
                  name: "Ace",
                  gender: "M",
                  mu: "42.00",
                  sigma: "3.10",
                  skill_tier: "black_diamond",
                  account_id: 1,
                  verified: true,
                },
                {
                  id: 11,
                  name: "Rookie",
                  gender: "F",
                  mu: "18.00",
                  sigma: "4.00",
                  skill_tier: "green",
                  account_id: null,
                  verified: false,
                },
              ],
              total: 2,
              page: 1,
              page_size: 25,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/payments")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              club_slug: "london-smash",
              year: 2026,
              month: 12,
              sessions: [
                {
                  id: 50,
                  uuid: "55555555-5555-5555-5555-555555555555",
                  date: "2026-12-20",
                  venue: "Main Hall",
                  price: "8.00",
                },
              ],
              players: [
                {
                  player_id: 10,
                  name: "Ace",
                  skill_tier: "black_diamond",
                  sessions_attended: 1,
                  unpaid_sessions: 1,
                  cells: [
                    {
                      session_id: 50,
                      player_session_id: 500,
                      paid: false,
                      games_played: 3,
                      payment_method: "",
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    // Legacy /payments path redirects into Members with the Payments tab open
    const { container } = renderApp(["/c/london-smash/payments"]);
    expect(await screen.findByRole("heading", { name: "Members" })).toBeInTheDocument();
    expect(await screen.findByText("1 unpaid")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Payments" })).toHaveAttribute("aria-selected", "true");

    // Switch to Players sub-tab -> subtle indicators rendered without tier label text
    fireEvent.click(screen.getByRole("tab", { name: /players/i }));
    expect(await screen.findByText("Ace")).toBeInTheDocument();
    expect(screen.getByText("Rookie")).toBeInTheDocument();
    expect(container.querySelector('[data-skill-tier="black_diamond"]')).not.toBeNull();
    expect(container.querySelector('[data-skill-tier="green"]')).not.toBeNull();
    expect(screen.queryByText(/black diamond/i)).not.toBeInTheDocument();
  });

  it("renders Player tab with historic rating chart, by-session toggle, and paginated match history deltas", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/accounts/me")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 2,
              email: "alice@smash.com",
              display_name: "Alice",
              email_verified: true,
              is_superuser: false,
              can_create_clubs: false,
              memberships: [
                {
                  id: 2,
                  role: "member",
                  status: "approved",
                  club: {
                    id: 1,
                    name: "London Smash",
                    slug: "london-smash",
                    max_courts: 4,
                    timezone: "Europe/London",
                  },
                  linked_player: { id: 10, name: "Alice", verified: true },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/player-profile")) {
        const isPage2 = url.includes("page=2");
        return Promise.resolve(
          new Response(
            JSON.stringify({
              club_slug: "london-smash",
              is_admin: false,
              has_linked_player: true,
              linked_player_id: 10,
              player: {
                id: 10,
                name: "Alice",
                gender: "F",
                mu: "29.40",
                sigma: "3.20",
                skill_tier: "red",
                games_played: 2,
                wins: 1,
                losses: 1,
                win_rate: 50.0,
                recent_mu_delta: "+0.65",
              },
              rating_history: [
                {
                  match_id: 101,
                  session_id: 1,
                  session_uuid: "11111111-1111-1111-1111-111111111111",
                  session_date: "2026-12-20",
                  session_venue: "Westway",
                  played_at: "2026-12-20T19:30:00Z",
                  mu_before: "29.20",
                  mu_after: "28.75",
                  mu_delta: "-0.45",
                  won: false,
                },
                {
                  match_id: 102,
                  session_id: 2,
                  session_uuid: "22222222-2222-2222-2222-222222222222",
                  session_date: "2026-12-27",
                  session_venue: "Main Hall",
                  played_at: "2026-12-27T20:00:00Z",
                  mu_before: "28.75",
                  mu_after: "29.40",
                  mu_delta: "0.65",
                  won: true,
                },
              ],
              matches: {
                items: isPage2
                  ? [
                      {
                        match_id: 101,
                        session_id: 1,
                        session_uuid: "11111111-1111-1111-1111-111111111111",
                        session_date: "2026-12-20",
                        session_venue: "Westway",
                        court_number: 2,
                        started_at: "2026-12-20T19:15:00Z",
                        finished_at: "2026-12-20T19:30:00Z",
                        cancelled: false,
                        player_team: 1,
                        outcome: "loss",
                        team1: [
                          { id: 10, name: "Alice", gender: "F", mu: null, skill_tier: "red" },
                          { id: 11, name: "Bob", gender: "M", mu: null, skill_tier: "blue" },
                        ],
                        team2: [
                          {
                            id: 12,
                            name: "Cara",
                            gender: "F",
                            mu: null,
                            skill_tier: "black_diamond",
                          },
                          { id: 13, name: "Dan", gender: "M", mu: null, skill_tier: "black" },
                        ],
                        team1_score: 16,
                        team2_score: 21,
                        mu_before: "29.20",
                        mu_after: "28.75",
                        mu_delta: "-0.45",
                      },
                    ]
                  : [
                      {
                        match_id: 102,
                        session_id: 2,
                        session_uuid: "22222222-2222-2222-2222-222222222222",
                        session_date: "2026-12-27",
                        session_venue: "Main Hall",
                        court_number: 1,
                        started_at: "2026-12-27T19:45:00Z",
                        finished_at: "2026-12-27T20:00:00Z",
                        cancelled: false,
                        player_team: 1,
                        outcome: "win",
                        team1: [
                          { id: 10, name: "Alice", gender: "F", mu: null, skill_tier: "red" },
                          { id: 13, name: "Dan", gender: "M", mu: null, skill_tier: "black" },
                        ],
                        team2: [
                          { id: 11, name: "Bob", gender: "M", mu: null, skill_tier: "blue" },
                          { id: 14, name: "Eve", gender: "F", mu: null, skill_tier: "green" },
                        ],
                        team1_score: 21,
                        team2_score: 14,
                        mu_before: "28.75",
                        mu_after: "29.40",
                        mu_delta: "0.65",
                      },
                    ],
                total: 2,
                page: isPage2 ? 2 : 1,
                page_size: 1,
                total_pages: 2,
                has_next: !isPage2,
                has_previous: isPage2,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const { container } = renderApp(["/c/london-smash/player"]);
    expect(await screen.findByRole("heading", { name: "Alice" })).toBeInTheDocument();
    expect(screen.getByText("29.40")).toBeInTheDocument();
    expect(screen.getByText("1W – 1L")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /historic rating progression chart/i })).toBeInTheDocument();
    expect(screen.getByText("21 – 14")).toBeInTheDocument();
    expect(screen.getAllByText("+0.65").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('[data-skill-tier="red"]')).not.toBeNull();
    expect(container.querySelector('[data-skill-tier="black"]')).not.toBeNull();

    // Switch chart granularity to By session
    fireEvent.click(screen.getByRole("tab", { name: "By session" }));
    expect(screen.getByRole("tab", { name: "By session" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    // Paginate match history to Page 2 -> older loss match with -0.45 delta and black_diamond opponent
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));
    expect(await screen.findByText("16 – 21")).toBeInTheDocument();
    expect(screen.getByText("-0.45")).toBeInTheDocument();
    expect(container.querySelector('[data-skill-tier="black_diamond"]')).not.toBeNull();
  });

  it("lets live session viewers browse older paginated match history when history_total exceeds live cap", async () => {
    const sessionUuid = "77777777-7777-7777-7777-777777777777";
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
      if (url.includes(`/api/tracker/sessions/${sessionUuid}/state`)) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              session: {
                id: 99,
                uuid: sessionUuid,
                club_slug: "london-smash",
                club_name: "London Smash",
                date: "2026-12-31",
                venue: "Main Hall",
                active: false,
                status: "past",
                max_courts: 4,
              },
              is_admin: false,
              is_club_member: false,
              has_linked_player: false,
              courts: [],
              upcoming_matches: [],
              waiting_players: [],
              paused_players: [],
              pairs: [],
              history_total: 55,
              history: [
                {
                  id: 550,
                  court_number: 1,
                  started_at: "2026-12-31T19:00:00Z",
                  finished_at: "2026-12-31T19:15:00Z",
                  cancelled: false,
                  team1: [
                    { id: 1, name: "Latest A", gender: "M", mu: null, skill_tier: "black" },
                    { id: 2, name: "Latest B", gender: "F", mu: null, skill_tier: "red" },
                  ],
                  team2: [
                    { id: 3, name: "Latest C", gender: "M", mu: null, skill_tier: "blue" },
                    { id: 4, name: "Latest D", gender: "F", mu: null, skill_tier: "green" },
                  ],
                  team1_score: 21,
                  team2_score: 18,
                  winner_team: 1,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes(`/api/tracker/sessions/${sessionUuid}/history`)) {
        const isPage2 = url.includes("page=2");
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: isPage2 ? 101 : 550,
                  court_number: 2,
                  started_at: "2026-12-31T18:00:00Z",
                  finished_at: "2026-12-31T18:15:00Z",
                  cancelled: false,
                  team1: [
                    {
                      id: 10,
                      name: isPage2 ? "Older Match Player" : "Latest A",
                      gender: "F",
                      mu: null,
                      skill_tier: "black_diamond",
                    },
                    { id: 11, name: "Partner X", gender: "M", mu: null, skill_tier: "red" },
                  ],
                  team2: [
                    { id: 12, name: "Opp Y", gender: "M", mu: null, skill_tier: "blue" },
                    { id: 13, name: "Opp Z", gender: "F", mu: null, skill_tier: "green" },
                  ],
                  team1_score: 21,
                  team2_score: 11,
                  winner_team: 1,
                },
              ],
              total: 55,
              page: isPage2 ? 2 : 1,
              page_size: 25,
              total_pages: 3,
              has_next: true,
              has_previous: isPage2,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    renderApp([`/s/${sessionUuid}`]);
    expect(await screen.findByText("55 played")).toBeInTheDocument();
    const browseBtn = screen.getByRole("button", { name: /browse all/i });
    fireEvent.click(browseBtn);

    expect(await screen.findByText("Page 1 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));
    expect(await screen.findByText("Older Match Player")).toBeInTheDocument();
  });
});



