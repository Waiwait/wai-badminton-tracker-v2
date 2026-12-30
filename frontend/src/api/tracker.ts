import { apiDelete, apiFetch, apiPatch, apiPost } from "./client";
import type { ClubSettings, Gender, PaymentReport, Player, SessionInfo } from "./types";

export function getClubSettings(slug: string): Promise<ClubSettings> {
  return apiFetch<ClubSettings>(`/api/tracker/clubs/${encodeURIComponent(slug)}/settings`);
}

export function updateClubSettings(
  slug: string,
  payload: Partial<Omit<ClubSettings, "id" | "slug">>
): Promise<ClubSettings> {
  return apiPatch<ClubSettings>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/settings`,
    payload
  );
}

export function listClubPlayers(
  slug: string,
  params?: { q?: string; unlinked?: boolean }
): Promise<Player[]> {
  const search = new URLSearchParams();
  if (params?.q) search.set("q", params.q);
  if (params?.unlinked) search.set("unlinked", "true");
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<Player[]>(`/api/tracker/clubs/${encodeURIComponent(slug)}/players${qs}`);
}

export function createClubPlayer(
  slug: string,
  payload: { name: string; gender: Gender; mu?: string; sigma?: string }
): Promise<Player> {
  return apiPost<Player>(`/api/tracker/clubs/${encodeURIComponent(slug)}/players`, payload);
}

export function updateClubPlayer(
  slug: string,
  playerId: number,
  payload: { name?: string; gender?: Gender; mu?: string; sigma?: string }
): Promise<Player> {
  return apiPatch<Player>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/players/${playerId}`,
    payload
  );
}

export function deleteClubPlayer(slug: string, playerId: number): Promise<{ status: string }> {
  return apiDelete<{ status: string }>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/players/${playerId}`
  );
}

export function listClubSessions(slug: string): Promise<SessionInfo[]> {
  return apiFetch<SessionInfo[]>(`/api/tracker/clubs/${encodeURIComponent(slug)}/sessions`);
}

export function createClubSession(
  slug: string,
  payload: { venue: string; session_date?: string; active?: boolean; initial_courts?: number }
): Promise<SessionInfo> {
  return apiPost<SessionInfo>(`/api/tracker/clubs/${encodeURIComponent(slug)}/sessions`, payload);
}

export function updateClubSession(
  slug: string,
  sessionUuid: string,
  payload: { venue?: string; session_date?: string; active?: boolean }
): Promise<SessionInfo> {
  return apiPatch<SessionInfo>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/sessions/${sessionUuid}`,
    payload
  );
}

export function getClubPayments(
  slug: string,
  params: { year: number; month: number; unpaidOnly?: boolean }
): Promise<PaymentReport> {
  const search = new URLSearchParams({
    year: String(params.year),
    month: String(params.month),
    unpaid_only: String(Boolean(params.unpaidOnly)),
  });
  return apiFetch<PaymentReport>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/payments?${search.toString()}`
  );
}

export function togglePayment(
  slug: string,
  playerSessionId: number
): Promise<{ player_session_id: number; paid: boolean }> {
  return apiPost<{ player_session_id: number; paid: boolean }>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/payments/${playerSessionId}/toggle`
  );
}
