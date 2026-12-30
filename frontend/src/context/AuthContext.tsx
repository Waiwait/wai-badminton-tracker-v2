import { createContext, useContext, type ReactNode } from "react";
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["auth", "me"],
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
    queryClient.setQueryData(["auth", "me"], account);
  };

  const refreshUser = async () => {
    await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
  };

  const logout = async () => {
    await apiLogout();
    queryClient.clear();
    queryClient.setQueryData(["auth", "me"], null);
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
