export type Gender = "M" | "F";

export type SkillTier = "black_diamond" | "black" | "red" | "blue" | "green";

export interface ClubSummary {
  id: number;
  name: string;
  slug: string;
  max_courts: number;
  timezone: string;
  is_admin_club?: boolean;
  session_signups_enabled?: boolean;
  payments_enabled?: boolean;
  monzo_payments_enabled?: boolean;
}

export interface LinkedPlayer {
  id: number;
  name: string;
  verified: boolean;
}

export interface Membership {
  id: number;
  role: "owner" | "admin" | "member";
  status: "pending" | "approved" | "rejected";
  club: ClubSummary;
  linked_player: LinkedPlayer | null;
}

export interface Account {
  id: number;
  email: string;
  display_name: string;
  email_verified: boolean;
  is_superuser: boolean;
  can_create_clubs: boolean;
  invited_club_slug?: string | null;
  memberships: Membership[];
}

export interface InviteInfo {
  club_name: string;
  club_slug: string;
  is_admin_club: boolean;
  grants_club_creator: boolean;
}

export interface ClubInvite {
  invite_enabled: boolean;
  invite_token: string | null;
  invite_url: string | null;
}

export interface UserClubBrief {
  club_id: number;
  club_name: string;
  club_slug: string;
  role: "owner" | "admin" | "member";
  status: "pending" | "approved" | "rejected";
}

export interface GlobalUserAdmin {
  id: number;
  email: string;
  display_name: string;
  email_verified: boolean;
  is_active: boolean;
  is_superuser: boolean;
  can_create_clubs: boolean;
  date_joined: string;
  last_login: string | null;
  clubs: UserClubBrief[];
}

export interface GlobalUserListResult {
  items: GlobalUserAdmin[];
  total: number;
  total_users: number;
  club_creator_count: number;
  superadmin_count: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface GlobalClubAdmin {
  id: number;
  name: string;
  slug: string;
  max_courts: number;
  timezone: string;
  is_admin_club?: boolean;
  created_at: string;
  member_count: number;
  player_count: number;
  session_count: number;
  owners: string[];
}

export interface GlobalClubListResult {
  items: GlobalClubAdmin[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface AuthConfig {
  google_enabled: boolean;
  email_enabled: boolean;
}

export interface ClubMemberAdmin {
  id: number;
  account_id: number;
  email: string;
  display_name: string;
  role: "owner" | "admin" | "member";
  status: "pending" | "approved" | "rejected";
  linked_player: LinkedPlayer | null;
}

export interface ClubMemberListResult {
  items: ClubMemberAdmin[];
  total: number;
  pending_count: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
}

export type PaymentMethod = "" | "manual" | "monzo";

export interface ClubSettings {
  id: number;
  name: string;
  slug: string;
  max_courts: number;
  timezone: string;
  venues: string[];
  games_played_weight: number;
  fairness_weight: number;
  played_with_weight: number;
  played_against_weight: number;
  gender_weight: number;
  skill_difference_weight: number;
  session_signups_enabled?: boolean;
  payments_enabled?: boolean;
  monzo_payments_enabled?: boolean;
  monzo_username?: string;
  default_session_price?: string | null;
  monzo_webhook_url?: string | null;
  monzo_account_id?: string;
  monzo_webhook_id?: string;
  monzo_last_webhook_at?: string | null;
  player_count?: number;
  players_needing_sigma_reset?: number;
}

export interface MonzoWebhookRegisterResult {
  webhook_id: string;
  account_id: string;
  webhook_url: string;
  already_registered: boolean;
}

export interface MonzoWebhookEvent {
  id: number;
  event_type: string;
  monzo_transaction_id: string;
  monzo_account_id?: string;
  amount_pence: number | null;
  currency: string;
  reference_text: string;
  status: "matched" | "already_paid" | "amount_mismatch" | "unmatched" | "ignored" | string;
  detail: string;
  matched_player_name: string | null;
  received_at: string;
}

export interface Player {
  id: number;
  name: string;
  gender: Gender;
  mu: string | null;
  sigma: string | null;
  skill_tier?: SkillTier | null;
  account_id: number | null;
  verified: boolean;
}

export interface PlayerListResult {
  items: Player[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface PlayerImportItem {
  name: string;
  gender?: string;
  mu?: string | number | null;
  sigma?: string | number | null;
}

export interface PlayerImportError {
  index: number;
  name: string;
  reason: string;
}

export interface PlayerBulkImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: PlayerImportError[];
  players: Player[];
}

export interface ResetSigmaResult {
  updated_count: number;
  total_players: number;
  sigma: string;
}

export interface InactivePlayer {
  id: number;
  name: string;
  gender: Gender;
  mu: string;
  sigma: string;
  last_attended: string | null;
  created_at: string;
  linked_account_email: string | null;
  membership_role: "owner" | "admin" | "member" | null;
  will_remove_membership: boolean;
}

export interface InactivePlayersPreview {
  months: number;
  cutoff_date: string;
  players: InactivePlayer[];
}

export interface RemoveInactivePlayersResult {
  months: number;
  cutoff_date: string;
  removed_players: number;
  removed_memberships: number;
  removed_player_names: string[];
}

export type SessionStatus = "live" | "upcoming" | "past";
export type SessionScope = "all" | "upcoming" | "past";

export interface SessionSignedUpPlayer {
  player_id: number;
  name: string;
  gender: Gender;
  skill_tier?: SkillTier | null;
  player_session_id?: number | null;
  paid?: boolean | null;
  payment_method?: PaymentMethod | null;
}

export interface SessionWaitlistPlayer {
  player_id: number;
  name: string;
  gender: Gender;
  skill_tier?: SkillTier | null;
  position: number;
}

export interface TransferCandidate {
  player_id: number;
  name: string;
  gender: Gender;
  skill_tier?: SkillTier | null;
  waitlist_position?: number | null;
}

export interface SessionViewerPayment {
  player_session_id: number;
  amount: string;
  currency: string;
  status: "pending" | "paid";
  payment_reference: string;
  monzo_me_url: string | null;
  payment_method: PaymentMethod;
  paid_at: string | null;
}

export interface SessionInfo {
  id: number;
  uuid: string;
  club_slug: string;
  club_name: string;
  date: string;
  start_time?: string | null;
  duration_minutes?: number;
  court_count?: number | null;
  venue: string;
  active: boolean;
  status?: SessionStatus;
  signup_open?: boolean;
  max_players?: number | null;
  price?: string | null;
  payments_enabled?: boolean;
  session_signups_enabled?: boolean;
  club_payments_enabled?: boolean;
  monzo_payments_enabled?: boolean;
  monzo_webhook_connected?: boolean;
  max_courts: number;
  player_count?: number;
  paid_count?: number | null;
  match_count?: number;
  is_signed_up?: boolean;
  viewer_payment?: SessionViewerPayment | null;
  signed_up_players?: SessionSignedUpPlayer[];
  waitlist_count?: number;
  viewer_waitlist_position?: number | null;
  waitlist?: SessionWaitlistPlayer[];
}

export interface SessionListResult {
  items: SessionInfo[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface PaymentSessionHeader {
  id: number;
  uuid: string;
  date: string;
  venue: string;
  price?: string | null;
}

export interface PaymentCell {
  session_id: number;
  player_session_id: number | null;
  paid: boolean;
  games_played: number;
  payment_method?: PaymentMethod;
  payment_reference?: string | null;
  paid_at?: string | null;
}

export interface PaymentPlayerRow {
  player_id: number;
  name: string;
  skill_tier?: SkillTier | null;
  sessions_attended: number;
  unpaid_sessions: number;
  cells: PaymentCell[];
}

export interface PaymentReport {
  club_slug: string;
  year: number;
  month: number;
  sessions: PaymentSessionHeader[];
  players: PaymentPlayerRow[];
  total_players?: number;
  total_unpaid?: number;
  page?: number;
  page_size?: number;
  total_pages?: number;
  has_next?: boolean;
  has_previous?: boolean;
}

export interface PlayerBrief {
  id: number;
  name: string;
  gender: Gender;
  mu: string | null;
  skill_tier?: SkillTier | null;
}

export interface SessionPlayer {
  player_session_id: number;
  player_id: number;
  name: string;
  gender: Gender;
  mu: string | null;
  skill_tier?: SkillTier | null;
  games_played: number;
  games_skipped: number;
  pause: boolean;
  paid: boolean;
}

export interface ActiveMatch {
  id: number;
  started_at: string;
  elapsed_seconds: number;
  team1: PlayerBrief[];
  team2: PlayerBrief[];
}

export interface Court {
  id: number;
  number: number;
  active: boolean;
  match: ActiveMatch | null;
}

export interface UpcomingMatch {
  id: number;
  queue_number: number;
  value: string;
  alternatives_remaining: number;
  team1: PlayerBrief[];
  team2: PlayerBrief[];
}

export interface SessionPair {
  id: number;
  kind: "pair" | "gender";
  player1_session_id: number;
  player1_name: string;
  player1_gender: Gender;
  player1_skill_tier?: SkillTier | null;
  player2_session_id: number | null;
  player2_name: string | null;
  player2_gender: Gender | null;
  player2_skill_tier?: SkillTier | null;
  required_gender: Gender | null;
}

export interface MatchHistoryItem {
  id: number;
  court_number: number;
  started_at: string;
  finished_at: string | null;
  cancelled: boolean;
  team1: PlayerBrief[];
  team2: PlayerBrief[];
  team1_score: number;
  team2_score: number;
  winner_team: number | null;
}

export interface SessionMatchHistoryPage {
  items: MatchHistoryItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface SessionState {
  session: SessionInfo;
  is_admin: boolean;
  is_club_member?: boolean;
  has_linked_player?: boolean;
  courts: Court[];
  upcoming_matches: UpcomingMatch[];
  waiting_players: SessionPlayer[];
  paused_players: SessionPlayer[];
  pairs: SessionPair[];
  history: MatchHistoryItem[];
  history_total?: number;
}

export interface FinishMatchResult {
  match_id: number;
  court_number: number;
  team1_score: number;
  team2_score: number;
  cancelled: boolean;
  winner_team: number | null;
}

export interface SwitchPlayersResult {
  swapped_in: "active_match" | "upcoming_match";
  queue_number: number | null;
}

export interface GenerateQueueResult {
  queue_number: number;
  generated_count: number;
  top_match: UpcomingMatch;
}

export interface RegenerateQueueResult {
  queue_number: number;
  remaining_count: number;
  top_match: UpcomingMatch | null;
}

export interface PlayerSummaryRow {
  rank: number;
  player_id: number;
  name: string;
  gender: Gender;
  skill_tier?: SkillTier | null;
  games: number;
  wins: number;
  losses: number;
  win_rate: number;
}

export interface SessionSummary {
  session: SessionInfo;
  leaderboard: PlayerSummaryRow[];
}

export interface PlayerProfileSummary {
  id: number;
  name: string;
  gender: Gender;
  mu: string;
  sigma: string;
  skill_tier: SkillTier;
  games_played: number;
  wins: number;
  losses: number;
  win_rate: number;
  recent_mu_delta: string | null;
}

export interface RatingHistoryPoint {
  match_id: number;
  session_id: number;
  session_uuid: string;
  session_date: string;
  session_venue: string;
  played_at: string;
  mu_before: string;
  mu_after: string;
  mu_delta: string;
  won: boolean | null;
}

export interface SessionRatingHistoryPoint {
  session_id: number;
  session_uuid: string;
  session_date: string;
  session_venue: string;
  games: number;
  mu_start: string;
  mu_end: string;
  mu_delta: string;
}

export interface PlayerMatchHistoryItem {
  match_id: number;
  session_id: number;
  session_uuid: string;
  session_date: string;
  session_venue: string;
  court_number: number;
  started_at: string;
  finished_at: string | null;
  cancelled: boolean;
  player_team: 1 | 2;
  outcome: "win" | "loss" | "draw" | "cancelled";
  team1: PlayerBrief[];
  team2: PlayerBrief[];
  team1_score: number;
  team2_score: number;
  mu_before: string | null;
  mu_after: string | null;
  mu_delta: string | null;
}

export interface PlayerMatchHistoryPage {
  items: PlayerMatchHistoryItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface PlayerProfile {
  club_slug: string;
  is_admin: boolean;
  has_linked_player: boolean;
  linked_player_id: number | null;
  player: PlayerProfileSummary | null;
  rating_history: RatingHistoryPoint[];
  session_rating_history?: SessionRatingHistoryPoint[];
  matches: PlayerMatchHistoryPage;
}
