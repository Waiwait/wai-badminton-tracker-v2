import { apiDelete, apiFetch, apiPatch, apiPost } from "./client";
import type {
  ClubSettings,
  Court,
  FinishMatchResult,
  Gender,
  GenerateQueueResult,
  InactivePlayersPreview,
  PaymentReport,
  Player,
  PlayerBulkImportResult,
  PlayerImportItem,
  RegenerateQueueResult,
  RemoveInactivePlayersResult,
  ResetSigmaResult,
  SessionInfo,
  SessionPair,
  SessionPlayer,
  SessionScope,
  SessionState,
  SessionSummary,
  SwitchPlayersResult,
} from "./types";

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

export function importClubPlayers(
  slug: string,
  payload: { players: PlayerImportItem[]; on_duplicate: "skip" | "update" }
): Promise<PlayerBulkImportResult> {
  return apiPost<PlayerBulkImportResult>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/players/import`,
    payload
  );
}

export function resetClubPlayersSigma(
  slug: string,
  sigma = "4.00"
): Promise<ResetSigmaResult> {
  return apiPost<ResetSigmaResult>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/players/reset-sigma`,
    { sigma }
  );
}

export function previewInactiveClubPlayers(
  slug: string,
  months = 6
): Promise<InactivePlayersPreview> {
  const search = new URLSearchParams({ months: String(months) });
  return apiFetch<InactivePlayersPreview>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/players/inactive?${search.toString()}`
  );
}

export function removeInactiveClubPlayers(
  slug: string,
  payload?: { months?: number; player_ids?: number[] }
): Promise<RemoveInactivePlayersResult> {
  return apiPost<RemoveInactivePlayersResult>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/players/remove-inactive`,
    payload ?? { months: 6 }
  );
}

export function listClubSessions(
  slug: string,
  scope: SessionScope = "all"
): Promise<SessionInfo[]> {
  const qs = scope ? `?scope=${encodeURIComponent(scope)}` : "";
  return apiFetch<SessionInfo[]>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/sessions${qs}`
  );
}

export function createClubSession(
  slug: string,
  payload: {
    venue: string;
    session_date?: string;
    start_time?: string | null;
    active?: boolean;
    signup_open?: boolean;
    max_players?: number | null;
    initial_courts?: number;
    save_venue?: boolean;
  }
): Promise<SessionInfo> {
  return apiPost<SessionInfo>(`/api/tracker/clubs/${encodeURIComponent(slug)}/sessions`, payload);
}

export function updateClubSession(
  slug: string,
  sessionUuid: string,
  payload: {
    venue?: string;
    session_date?: string;
    start_time?: string | null;
    clear_start_time?: boolean;
    active?: boolean;
    signup_open?: boolean;
    max_players?: number | null;
    clear_max_players?: boolean;
    save_venue?: boolean;
  }
): Promise<SessionInfo> {
  return apiPatch<SessionInfo>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/sessions/${sessionUuid}`,
    payload
  );
}

export function deleteClubSession(
  slug: string,
  sessionUuid: string
): Promise<{ status: string }> {
  return apiDelete<{ status: string }>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/sessions/${sessionUuid}`
  );
}

export function signUpForSession(uuid: string): Promise<SessionInfo> {
  return apiPost<SessionInfo>(`/api/tracker/sessions/${uuid}/signup`);
}

export function cancelSessionSignup(uuid: string): Promise<SessionInfo> {
  return apiDelete<SessionInfo>(`/api/tracker/sessions/${uuid}/signup`);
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

// ---- Live Session & Summary ----

export function getSessionState(uuid: string): Promise<SessionState> {
  return apiFetch<SessionState>(`/api/tracker/sessions/${uuid}/state`);
}

export function getSessionSummary(uuid: string): Promise<SessionSummary> {
  return apiFetch<SessionSummary>(`/api/tracker/sessions/${uuid}/summary`);
}

export function addPlayersToSession(uuid: string, playerIds: number[]): Promise<SessionPlayer[]> {
  return apiPost<SessionPlayer[]>(`/api/tracker/sessions/${uuid}/players`, {
    player_ids: playerIds,
  });
}

export function removePlayerFromSession(
  uuid: string,
  playerId: number
): Promise<{ status: string }> {
  return apiDelete<{ status: string }>(`/api/tracker/sessions/${uuid}/players/${playerId}`);
}

export function setPlayerPause(
  uuid: string,
  playerId: number,
  pause: boolean
): Promise<SessionPlayer> {
  return apiPost<SessionPlayer>(`/api/tracker/sessions/${uuid}/players/${playerId}/pause`, {
    pause,
  });
}

export function addCourt(uuid: string): Promise<Court> {
  return apiPost<Court>(`/api/tracker/sessions/${uuid}/courts`);
}

export function disableCourt(uuid: string, courtId: number): Promise<Court> {
  return apiPost<Court>(`/api/tracker/sessions/${uuid}/courts/${courtId}/disable`);
}

export function generateQueue(uuid: string, queueNumber: number): Promise<GenerateQueueResult> {
  return apiPost<GenerateQueueResult>(
    `/api/tracker/sessions/${uuid}/queue/${queueNumber}/generate`
  );
}

export function regenerateQueue(
  uuid: string,
  upcomingMatchId: number
): Promise<RegenerateQueueResult> {
  return apiPost<RegenerateQueueResult>(
    `/api/tracker/sessions/${uuid}/queue/${upcomingMatchId}/regenerate`
  );
}

export function clearQueue(uuid: string, queueNumber: number): Promise<{ status: string }> {
  return apiDelete<{ status: string }>(`/api/tracker/sessions/${uuid}/queue/${queueNumber}`);
}

export function startMatchOnCourt(
  uuid: string,
  courtId: number,
  upcomingMatchId?: number
): Promise<{ match_id: number; court_id: number }> {
  return apiPost<{ match_id: number; court_id: number }>(
    `/api/tracker/sessions/${uuid}/courts/${courtId}/start-match`,
    upcomingMatchId !== undefined ? { upcoming_match_id: upcomingMatchId } : {}
  );
}

export function finishMatch(
  uuid: string,
  matchId: number,
  team1Score: number,
  team2Score: number
): Promise<FinishMatchResult> {
  return apiPost<FinishMatchResult>(`/api/tracker/sessions/${uuid}/matches/${matchId}/finish`, {
    team1_score: team1Score,
    team2_score: team2Score,
  });
}

export function switchPlayers(
  uuid: string,
  playerOutId: number,
  playerInId: number
): Promise<SwitchPlayersResult> {
  return apiPost<SwitchPlayersResult>(`/api/tracker/sessions/${uuid}/switch-players`, {
    player_out_id: playerOutId,
    player_in_id: playerInId,
  });
}

export function createPair(
  uuid: string,
  payload: {
    player1_session_id: number;
    player2_session_id?: number | null;
    required_gender?: Gender | null;
  }
): Promise<SessionPair> {
  return apiPost<SessionPair>(`/api/tracker/sessions/${uuid}/pairs`, payload);
}

export function deletePair(
  uuid: string,
  pairId: number,
  kind: "pair" | "gender"
): Promise<{ status: string }> {
  return apiDelete<{ status: string }>(
    `/api/tracker/sessions/${uuid}/pairs/${pairId}?kind=${kind}`
  );
}
