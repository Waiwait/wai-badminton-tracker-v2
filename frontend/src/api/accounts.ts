import { apiFetch, apiPatch, apiPost } from "./client";
import type {
  Account,
  ClubMemberAdmin,
  ClubSummary,
  GlobalClubAdmin,
  GlobalUserAdmin,
  Membership,
} from "./types";

export function fetchMe(): Promise<Account> {
  return apiFetch<Account>("/api/accounts/me");
}

export function signup(payload: {
  email: string;
  password: string;
  display_name: string;
}): Promise<Account> {
  return apiPost<Account>("/api/accounts/signup", payload);
}

export function login(payload: { email: string; password: string }): Promise<Account> {
  return apiPost<Account>("/api/accounts/login", payload);
}

export function logout(): Promise<{ status: string }> {
  return apiPost<{ status: string }>("/api/accounts/logout");
}

export function createClub(payload: {
  name: string;
  slug?: string;
  max_courts?: number;
  timezone?: string;
}): Promise<ClubSummary> {
  return apiPost<ClubSummary>("/api/accounts/clubs", payload);
}

export function requestJoinClub(slug: string): Promise<Membership> {
  return apiPost<Membership>(`/api/accounts/clubs/${encodeURIComponent(slug)}/join`);
}

export function listClubMemberships(
  slug: string,
  status?: "pending" | "approved" | "rejected"
): Promise<ClubMemberAdmin[]> {
  const qs = status ? `?status=${status}` : "";
  return apiFetch<ClubMemberAdmin[]>(`/api/accounts/clubs/${encodeURIComponent(slug)}/memberships${qs}`);
}

export function reviewMembership(
  slug: string,
  membershipId: number,
  payload: {
    action: "approve" | "reject";
    role?: "member" | "admin";
    player_id?: number | null;
  }
): Promise<ClubMemberAdmin> {
  return apiPost<ClubMemberAdmin>(
    `/api/accounts/clubs/${encodeURIComponent(slug)}/memberships/${membershipId}/review`,
    payload
  );
}

export function linkMemberPlayer(
  slug: string,
  membershipId: number,
  playerId: number | null
): Promise<ClubMemberAdmin> {
  return apiPost<ClubMemberAdmin>(
    `/api/accounts/clubs/${encodeURIComponent(slug)}/memberships/${membershipId}/link-player`,
    { player_id: playerId }
  );
}

export function listGlobalUsers(q?: string): Promise<GlobalUserAdmin[]> {
  const qs = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  return apiFetch<GlobalUserAdmin[]>(`/api/accounts/admin/users${qs}`);
}

export function updateGlobalUser(
  userId: number,
  payload: {
    can_create_clubs?: boolean;
    is_superuser?: boolean;
    is_active?: boolean;
  }
): Promise<GlobalUserAdmin> {
  return apiPatch<GlobalUserAdmin>(`/api/accounts/admin/users/${userId}`, payload);
}

export function listGlobalClubs(): Promise<GlobalClubAdmin[]> {
  return apiFetch<GlobalClubAdmin[]>("/api/accounts/admin/clubs");
}
