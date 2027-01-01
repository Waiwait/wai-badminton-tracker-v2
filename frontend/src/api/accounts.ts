import { apiDelete, apiFetch, apiPatch, apiPost } from "./client";
import type {
  Account,
  AuthConfig,
  ClubInvite,
  ClubMemberAdmin,
  ClubMemberListResult,
  ClubSummary,
  GlobalClubListResult,
  GlobalUserAdmin,
  GlobalUserListResult,
  InviteInfo,
  Membership,
} from "./types";

export function fetchMe(): Promise<Account> {
  return apiFetch<Account>("/api/accounts/me");
}

export function updateMe(payload: { display_name: string }): Promise<Account> {
  return apiPatch<Account>("/api/accounts/me", payload);
}

export function fetchAuthConfig(): Promise<AuthConfig> {
  return apiFetch<AuthConfig>("/api/accounts/auth-config");
}

export function requestEmailLogin(
  email: string,
  inviteToken?: string,
  next?: string
): Promise<{
  status: string;
  expires_in_seconds: number;
}> {
  return apiPost<{ status: string; expires_in_seconds: number }>("/api/accounts/email/request", {
    email,
    ...(inviteToken ? { invite_token: inviteToken } : {}),
    ...(next && next.startsWith("/") && !next.startsWith("//") ? { next } : {}),
  });
}

export function verifyEmailLogin(
  payload: { token: string } | { email: string; code: string; invite_token?: string }
): Promise<Account> {
  return apiPost<Account>("/api/accounts/email/verify", payload);
}

export function getGoogleLoginUrl(next?: string, inviteToken?: string): string {
  const params = new URLSearchParams();
  if (next && next.startsWith("/") && !next.startsWith("//")) {
    params.set("next", next);
  }
  if (inviteToken) {
    params.set("invite", inviteToken);
  }
  const qs = params.toString();
  return qs ? `/api/accounts/google/start?${qs}` : "/api/accounts/google/start";
}

export function getInviteInfo(inviteToken: string): Promise<InviteInfo> {
  return apiFetch<InviteInfo>(`/api/accounts/invites/${encodeURIComponent(inviteToken)}`);
}

export function acceptInvite(inviteToken: string): Promise<Account> {
  return apiPost<Account>(`/api/accounts/invites/${encodeURIComponent(inviteToken)}/accept`);
}

export function getClubInvite(slug: string): Promise<ClubInvite> {
  return apiFetch<ClubInvite>(`/api/accounts/clubs/${encodeURIComponent(slug)}/invite`);
}

export function updateClubInvite(slug: string, inviteEnabled: boolean): Promise<ClubInvite> {
  return apiPatch<ClubInvite>(`/api/accounts/clubs/${encodeURIComponent(slug)}/invite`, {
    invite_enabled: inviteEnabled,
  });
}

export function rotateClubInvite(slug: string): Promise<ClubInvite> {
  return apiPost<ClubInvite>(`/api/accounts/clubs/${encodeURIComponent(slug)}/invite/rotate`);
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
  params?:
    | "pending"
    | "approved"
    | "rejected"
    | {
        status?: "pending" | "approved" | "rejected";
        q?: string;
        page?: number;
        pageSize?: number;
      }
): Promise<ClubMemberListResult> {
  const search = new URLSearchParams();
  if (typeof params === "string") {
    search.set("status", params);
  } else if (params) {
    if (params.status) search.set("status", params.status);
    if (params.q?.trim()) search.set("q", params.q.trim());
    if (params.page) search.set("page", String(params.page));
    if (params.pageSize) search.set("page_size", String(params.pageSize));
  }
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<ClubMemberListResult>(
    `/api/accounts/clubs/${encodeURIComponent(slug)}/memberships${qs}`
  );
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

export function updateMemberRole(
  slug: string,
  membershipId: number,
  role: "member" | "admin"
): Promise<ClubMemberAdmin> {
  return apiPatch<ClubMemberAdmin>(
    `/api/accounts/clubs/${encodeURIComponent(slug)}/memberships/${membershipId}`,
    { role }
  );
}

export function removeClubMember(
  slug: string,
  membershipId: number
): Promise<{ status: string }> {
  return apiDelete<{ status: string }>(
    `/api/accounts/clubs/${encodeURIComponent(slug)}/memberships/${membershipId}`
  );
}

export function listGlobalUsers(params?: {
  q?: string;
  roleFilter?: "all" | "club_creators" | "superadmins" | "regular";
  page?: number;
  pageSize?: number;
}): Promise<GlobalUserListResult> {
  const search = new URLSearchParams();
  if (params?.q?.trim()) search.set("q", params.q.trim());
  if (params?.roleFilter && params.roleFilter !== "all") {
    search.set("role_filter", params.roleFilter);
  }
  if (params?.page) search.set("page", String(params.page));
  if (params?.pageSize) search.set("page_size", String(params.pageSize));
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<GlobalUserListResult>(`/api/accounts/admin/users${qs}`);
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

export function listGlobalClubs(params?: {
  q?: string;
  page?: number;
  pageSize?: number;
}): Promise<GlobalClubListResult> {
  const search = new URLSearchParams();
  if (params?.q?.trim()) search.set("q", params.q.trim());
  if (params?.page) search.set("page", String(params.page));
  if (params?.pageSize) search.set("page_size", String(params.pageSize));
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<GlobalClubListResult>(`/api/accounts/admin/clubs${qs}`);
}
