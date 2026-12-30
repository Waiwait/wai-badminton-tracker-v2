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
  memberships: Membership[];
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

export interface SessionInfo {
  id: number;
  uuid: string;
  club_slug: string;
  club_name: string;
  date: string;
  venue: string;
  active: boolean;
  max_courts: number;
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
