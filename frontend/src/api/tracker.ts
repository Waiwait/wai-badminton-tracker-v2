import { apiDelete, apiFetch, apiPatch, apiPost } from "./client";
import type {
  TransferCandidate,
  ClubSettings,
  Court,
  FinishMatchResult,
  Gender,
  GenerateQueueResult,
  InactivePlayersPreview,
  MonzoWebhookEvent,
  MonzoWebhookRegisterResult,
  PaymentMethod,
  PaymentReport,
  Player,
  PlayerBulkImportResult,
  PlayerImportItem,
  PlayerListResult,
  PlayerProfile,
  RegenerateQueueResult,
  RemoveInactivePlayersResult,
  ResetSigmaResult,
  SessionInfo,
  SessionListResult,
  SessionMatchHistoryPage,
  SessionPair,
  SessionPlayer,
  SessionScope,
  SessionState,
  SessionSummary,
  SwitchPlayersResult,
} from "./types";

export interface ClubSettingsUpdatePayload {
  name?: string;
  max_courts?: number;
  timezone?: string;
  venues?: string[];
  games_played_weight?: number;
  fairness_weight?: number;
  played_with_weight?: number;
  played_against_weight?: number;
  gender_weight?: number;
  skill_difference_weight?: number;
  session_signups_enabled?: boolean;
  payments_enabled?: boolean;
  monzo_payments_enabled?: boolean;
  monzo_username?: string;
  default_session_price?: string | number | null;
  clear_default_session_price?: boolean;
  monzo_account_id?: string;
}

export function getClubSettings(slug: string): Promise<ClubSettings> {
  return apiFetch<ClubSettings>(`/api/tracker/clubs/${encodeURIComponent(slug)}/settings`);
}

export function updateClubSettings(
  slug: string,
  payload: ClubSettingsUpdatePayload
): Promise<ClubSettings> {
  return apiPatch<ClubSettings>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/settings`,
    payload
  );
}

export function rotateMonzoWebhookSecret(slug: string): Promise<ClubSettings> {
  return apiPost<ClubSettings>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/monzo/rotate-webhook-secret`
  );
}

export function registerMonzoWebhook(
  slug: string,
  payload: { access_token: string; account_id?: string }
): Promise<MonzoWebhookRegisterResult> {
  return apiPost<MonzoWebhookRegisterResult>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/monzo/register-webhook`,
    payload
  );
}

export function disconnectMonzoWebhook(
  slug: string,
  payload?: { access_token?: string; rotate_secret?: boolean }
): Promise<ClubSettings> {
  return apiPost<ClubSettings>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/monzo/disconnect-webhook`,
    payload ?? { rotate_secret: true }
  );
}

export function listMonzoWebhookEvents(
  slug: string,
  limit = 20
): Promise<MonzoWebhookEvent[]> {
  const qs = `?limit=${encodeURIComponent(String(limit))}`;
  return apiFetch<MonzoWebhookEvent[]>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/monzo/events${qs}`
  );
}

export function listClubPlayers(
  slug: string,
  params?: {
    q?: string;
    gender?: Gender;
    unlinked?: boolean;
    page?: number;
    pageSize?: number;
  }
): Promise<PlayerListResult> {
  const search = new URLSearchParams();
  if (params?.q?.trim()) search.set("q", params.q.trim());
  if (params?.gender) search.set("gender", params.gender);
  if (params?.unlinked) search.set("unlinked", "true");
  if (params?.page) search.set("page", String(params.page));
  if (params?.pageSize) search.set("page_size", String(params.pageSize));
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<PlayerListResult>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/players${qs}`
  );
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

export function getPlayerProfile(
  slug: string,
  options?: { playerId?: number | null; page?: number; pageSize?: number }
): Promise<PlayerProfile> {
  const search = new URLSearchParams();
  if (options?.playerId != null) search.set("player_id", String(options.playerId));
  if (options?.page) search.set("page", String(options.page));
  if (options?.pageSize) search.set("page_size", String(options.pageSize));
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<PlayerProfile>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/player-profile${qs}`
  );
}

export function listClubSessions(
  slug: string,
  scope: SessionScope = "all",
  options?: { page?: number; pageSize?: number }
): Promise<SessionListResult> {
  const search = new URLSearchParams();
  if (scope) search.set("scope", scope);
  if (options?.page) search.set("page", String(options.page));
  if (options?.pageSize) search.set("page_size", String(options.pageSize));
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<SessionListResult>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/sessions${qs}`
  );
}

export function createClubSession(
  slug: string,
  payload: {
    venue: string;
    session_date?: string;
    start_time?: string | null;
    duration_minutes?: number;
    court_count?: number | null;
    active?: boolean;
    signup_open?: boolean;
    max_players?: number | null;
    price?: string | number | null;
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
    duration_minutes?: number;
    court_count?: number | null;
    clear_court_count?: boolean;
    active?: boolean;
    signup_open?: boolean;
    max_players?: number | null;
    clear_max_players?: boolean;
    price?: string | number | null;
    clear_price?: boolean;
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

export function getTransferCandidates(uuid: string): Promise<TransferCandidate[]> {
  return apiFetch<TransferCandidate[]>(`/api/tracker/sessions/${uuid}/transfer-candidates`);
}

export function transferSessionSpot(uuid: string, toPlayerId: number): Promise<SessionInfo> {
  return apiPost<SessionInfo>(`/api/tracker/sessions/${uuid}/transfer`, {
    to_player_id: toPlayerId,
  });
}

export function cancelSessionSignup(uuid: string): Promise<SessionInfo> {
  return apiDelete<SessionInfo>(`/api/tracker/sessions/${uuid}/signup`);
}

export function getClubPayments(
  slug: string,
  params: {
    year: number;
    month: number;
    unpaidOnly?: boolean;
    q?: string;
    page?: number;
    pageSize?: number;
  }
): Promise<PaymentReport> {
  const search = new URLSearchParams({
    year: String(params.year),
    month: String(params.month),
    unpaid_only: String(Boolean(params.unpaidOnly)),
  });
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.page) search.set("page", String(params.page));
  if (params.pageSize) search.set("page_size", String(params.pageSize));
  return apiFetch<PaymentReport>(
    `/api/tracker/clubs/${encodeURIComponent(slug)}/payments?${search.toString()}`
  );
}

export function togglePayment(
  slug: string,
  playerSessionId: number
): Promise<{
  player_session_id: number;
  paid: boolean;
  payment_method?: PaymentMethod;
  paid_at?: string | null;
}> {
  return apiPost<{
    player_session_id: number;
    paid: boolean;
    payment_method?: PaymentMethod;
    paid_at?: string | null;
  }>(`/api/tracker/clubs/${encodeURIComponent(slug)}/payments/${playerSessionId}/toggle`);
}

// ---- Live Session & Summary ----

export function getSessionState(uuid: string): Promise<SessionState> {
  return apiFetch<SessionState>(`/api/tracker/sessions/${uuid}/state`);
}

export function getSessionHistory(
  uuid: string,
  options?: { page?: number; pageSize?: number }
): Promise<SessionMatchHistoryPage> {
  const search = new URLSearchParams();
  if (options?.page) search.set("page", String(options.page));
  if (options?.pageSize) search.set("page_size", String(options.pageSize));
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiFetch<SessionMatchHistoryPage>(`/api/tracker/sessions/${uuid}/history${qs}`);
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
