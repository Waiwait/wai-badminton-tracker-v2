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
      if (url.endsWith("/api/accounts/admin/users") && method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify(userState), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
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
      if (url.endsWith("/api/accounts/admin/clubs")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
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
            ]),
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

    renderApp(["/c/london-smash/roster"]);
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

  it("resets variance (sigma) to 4.00 for all club players from RosterPage", async () => {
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
      if (url.endsWith("/api/tracker/clubs/london-smash/players")) {
        return Promise.resolve(
          new Response(JSON.stringify(playersState), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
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

    renderApp(["/c/london-smash/roster"]);
    expect(await screen.findByText("Alice")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /reset σ to 4/i }));
    expect(
      await screen.findByText(/1 of 2 players will have σ reset to 4\.00/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /reset σ to 4\.00/i }));

    expect(await screen.findByText(/reset σ to 4\.00 for 1 player/i)).toBeInTheDocument();
    expect(resetPayload).toEqual({ sigma: "4.00" });
  });

  it("previews inactive members, allows unchecking exceptions, and removes selected players", async () => {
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
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url.endsWith("/api/tracker/clubs/london-smash/players")) {
        return Promise.resolve(
          new Response(JSON.stringify(playersState), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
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

    renderApp(["/c/london-smash/roster"]);
    expect(await screen.findByText("Active Player")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /remove inactive/i }));
    expect(await screen.findByText(/removes membership/i)).toBeInTheDocument();
    expect(screen.getByText(/last attended: 2026-05-01/i)).toBeInTheDocument();
    expect(screen.getByText(/never attended · added 2025-11-15/i)).toBeInTheDocument();

    // Uncheck Injured Regular so only Old Member is removed
    const checkboxes = screen.getAllByRole("checkbox");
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
      if (url.endsWith("/api/tracker/clubs/london-smash/sessions") && method === "GET") {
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
      if (url.endsWith("/api/tracker/clubs/london-smash/sessions") && method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify(sessionsState), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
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
    expect(await screen.findByText("Westway Sports Centre")).toBeInTheDocument();
    expect(screen.getByText("8 players")).toBeInTheDocument();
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
      if (url.includes("/memberships")) {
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
