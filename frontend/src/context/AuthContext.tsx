import { createContext, useContext, useReducer, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { fetchMe, logout as apiLogout } from "@/api/accounts";
import { ApiError } from "@/api/client";
import type { Account, Membership } from "@/api/types";

interface AuthContextValue {
  user: Account | null;
  isLoading: boolean;
  isSuperadmin: boolean;
  canCreateClubs: boolean;
  adminClubs: Membership[];
  isAdminOf: (slug: string) => boolean;
  setUser: (account: Account | null) => void;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const AUTH_ME_QUERY_KEY = ["auth", "me"] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [, syncAuthState] = useReducer((n: number) => n + 1, 0);

  const { data, isLoading } = useQuery({
    queryKey: AUTH_ME_QUERY_KEY,
    queryFn: async () => {
      try {
        return await fetchMe();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    retry: false,
    staleTime: 60_000,
  });

  const user = data ?? null;
  const isSuperadmin = Boolean(user?.is_superuser);
  const canCreateClubs = Boolean(user?.is_superuser || user?.can_create_clubs);
  const adminClubs = (user?.memberships ?? []).filter(
    (m) => m.status === "approved" && (m.role === "owner" || m.role === "admin")
  );

  const isAdminOf = (slug: string) => adminClubs.some((m) => m.club.slug === slug);

  const setUser = (account: Account | null) => {
    queryClient.setQueryData(AUTH_ME_QUERY_KEY, account);
    syncAuthState();
  };

  const refreshUser = async () => {
    await queryClient.invalidateQueries({ queryKey: AUTH_ME_QUERY_KEY });
  };

  const logout = async () => {
    try {
      await apiLogout();
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        throw err;
      }
    }
    await queryClient.cancelQueries();
    queryClient.setQueryData(AUTH_ME_QUERY_KEY, null);
    queryClient.removeQueries({
      predicate: (query) =>
        !(query.queryKey.length === 2 && query.queryKey[0] === "auth" && query.queryKey[1] === "me"),
    });
    queryClient.getMutationCache().clear();
    syncAuthState();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isSuperadmin,
        canCreateClubs,
        adminClubs,
        isAdminOf,
        setUser,
        refreshUser,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
