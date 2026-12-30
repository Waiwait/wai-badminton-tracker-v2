import { apiFetch, apiPost } from "./client";
import type { Account, ClubMemberAdmin, ClubSummary, Membership } from "./types";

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
