import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, vi } from "vitest";

import { ToastProvider } from "@/components/ui/Toast";
import { AuthProvider } from "@/context/AuthContext";
import App from "./App";

function renderApp(initialEntries: string[] = ["/"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("App routing and console shell", () => {
  it("redirects unauthenticated users to the login screen", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    );

    renderApp(["/"]);
    expect(await screen.findByText("Welcome back")).toBeInTheDocument();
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
});
