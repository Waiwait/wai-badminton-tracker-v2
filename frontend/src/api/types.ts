export type Gender = "M" | "F";

export interface ClubSummary {
  id: number;
  name: string;
  slug: string;
  max_courts: number;
  timezone: string;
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
  memberships: Membership[];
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

export interface GlobalClubAdmin {
  id: number;
  name: string;
  slug: string;
  max_courts: number;
  timezone: string;
  created_at: string;
  member_count: number;
  player_count: number;
  session_count: number;
  owners: string[];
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
}

export interface Player {
  id: number;
  name: string;
  gender: Gender;
  mu: string | null;
  sigma: string | null;
  account_id: number | null;
  verified: boolean;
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
}

export interface SessionInfo {
  id: number;
  uuid: string;
  club_slug: string;
  club_name: string;
  date: string;
  start_time?: string | null;
  venue: string;
  active: boolean;
  status?: SessionStatus;
  signup_open?: boolean;
  max_players?: number | null;
  max_courts: number;
  player_count?: number;
  match_count?: number;
  is_signed_up?: boolean;
  signed_up_players?: SessionSignedUpPlayer[];
}

export interface PaymentSessionHeader {
  id: number;
  uuid: string;
  date: string;
  venue: string;
}

export interface PaymentCell {
  session_id: number;
  player_session_id: number | null;
  paid: boolean;
  games_played: number;
}

export interface PaymentPlayerRow {
  player_id: number;
  name: string;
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
}

export interface PlayerBrief {
  id: number;
  name: string;
  gender: Gender;
  mu: string | null;
}

export interface SessionPlayer {
  player_session_id: number;
  player_id: number;
  name: string;
  gender: Gender;
  mu: string | null;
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
  player2_session_id: number | null;
  player2_name: string | null;
  player2_gender: Gender | null;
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
  games: number;
  wins: number;
  losses: number;
  win_rate: number;
}

export interface SessionSummary {
  session: SessionInfo;
  leaderboard: PlayerSummaryRow[];
}
