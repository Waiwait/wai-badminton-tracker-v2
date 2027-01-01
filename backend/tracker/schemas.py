from datetime import date, datetime, time
from decimal import Decimal
from typing import Literal
from uuid import UUID

from ninja import Schema

# ---- Club Settings & Members ----

SkillTier = Literal["black_diamond", "black", "red", "blue", "green"]


class ClubSettingsOut(Schema):
    id: int
    name: str
    slug: str
    max_courts: int
    timezone: str
    venues: list[str]
    games_played_weight: int
    fairness_weight: int
    played_with_weight: int
    played_against_weight: int
    gender_weight: int
    skill_difference_weight: int
    session_signups_enabled: bool = False
    payments_enabled: bool = False
    monzo_payments_enabled: bool = False
    monzo_username: str = ""
    default_session_price: Decimal | None = None
    monzo_webhook_url: str | None = None
    monzo_account_id: str = ""
    monzo_webhook_id: str = ""
    monzo_last_webhook_at: datetime | None = None
    player_count: int = 0
    players_needing_sigma_reset: int = 0


class ClubSettingsUpdateIn(Schema):
    name: str | None = None
    max_courts: int | None = None
    timezone: str | None = None
    venues: list[str] | None = None
    games_played_weight: int | None = None
    fairness_weight: int | None = None
    played_with_weight: int | None = None
    played_against_weight: int | None = None
    gender_weight: int | None = None
    skill_difference_weight: int | None = None
    session_signups_enabled: bool | None = None
    payments_enabled: bool | None = None
    monzo_payments_enabled: bool | None = None
    monzo_username: str | None = None
    default_session_price: Decimal | float | int | str | None = None
    clear_default_session_price: bool = False
    monzo_account_id: str | None = None


class MonzoWebhookRegisterIn(Schema):
    access_token: str
    account_id: str | None = None


class MonzoWebhookRegisterOut(Schema):
    webhook_id: str
    account_id: str
    webhook_url: str
    already_registered: bool = False


class MonzoWebhookDisconnectIn(Schema):
    access_token: str | None = None
    rotate_secret: bool = True


class MonzoWebhookEventOut(Schema):
    id: int
    event_type: str
    monzo_transaction_id: str
    monzo_account_id: str = ""
    amount_pence: int | None = None
    currency: str
    reference_text: str
    status: str
    detail: str
    matched_player_name: str | None = None
    received_at: datetime


class MonzoWebhookReceiveOut(Schema):
    status: str
    detail: str
    duplicate: bool = False


class PlayerOut(Schema):
    id: int
    name: str
    gender: Literal["M", "F"]
    mu: Decimal | None = None
    sigma: Decimal | None = None
    skill_tier: SkillTier | None = None
    account_id: int | None = None
    verified: bool = False


class PlayerListOut(Schema):
    items: list[PlayerOut]
    total: int
    page: int
    page_size: int
    total_pages: int
    has_next: bool
    has_previous: bool


class PlayerCreateIn(Schema):
    name: str
    gender: Literal["M", "F"] = "M"
    mu: Decimal = Decimal("25.00")
    sigma: Decimal = Decimal("4.00")


class PlayerUpdateIn(Schema):
    name: str | None = None
    gender: Literal["M", "F"] | None = None
    mu: Decimal | None = None
    sigma: Decimal | None = None


class PlayerImportItemIn(Schema):
    name: str
    gender: str = "M"
    mu: Decimal | float | int | str | None = None
    sigma: Decimal | float | int | str | None = None


class PlayerBulkImportIn(Schema):
    players: list[PlayerImportItemIn]
    on_duplicate: Literal["skip", "update"] = "skip"


class PlayerImportErrorOut(Schema):
    index: int
    name: str
    reason: str


class PlayerBulkImportOut(Schema):
    created: int
    updated: int
    skipped: int
    errors: list[PlayerImportErrorOut]
    players: list[PlayerOut]


class ResetSigmaIn(Schema):
    sigma: Decimal = Decimal("4.00")


class ResetSigmaOut(Schema):
    updated_count: int
    total_players: int
    sigma: Decimal


class InactivePlayerOut(Schema):
    id: int
    name: str
    gender: Literal["M", "F"]
    mu: Decimal
    sigma: Decimal
    last_attended: date | None = None
    created_at: datetime
    linked_account_email: str | None = None
    membership_role: Literal["owner", "admin", "member"] | None = None
    will_remove_membership: bool = False


class InactivePlayersPreviewOut(Schema):
    months: int
    cutoff_date: date
    players: list[InactivePlayerOut]


class RemoveInactivePlayersIn(Schema):
    months: int = 6
    player_ids: list[int] | None = None


class RemoveInactivePlayersOut(Schema):
    months: int
    cutoff_date: date
    removed_players: int
    removed_memberships: int
    removed_player_names: list[str]


# ---- Sessions ----


class SessionSignedUpPlayerOut(Schema):
    player_id: int
    name: str
    gender: Literal["M", "F"]
    skill_tier: SkillTier | None = None
    player_session_id: int | None = None
    paid: bool | None = None
    payment_method: Literal["", "manual", "monzo"] | None = None


class SessionWaitlistPlayerOut(Schema):
    player_id: int
    name: str
    gender: Literal["M", "F"]
    skill_tier: SkillTier | None = None
    position: int


class TransferCandidateOut(Schema):
    player_id: int
    name: str
    gender: Literal["M", "F"]
    skill_tier: SkillTier | None = None
    waitlist_position: int | None = None


class SessionTransferIn(Schema):
    to_player_id: int


class SessionViewerPaymentOut(Schema):
    player_session_id: int
    amount: Decimal
    currency: str = "GBP"
    status: Literal["pending", "paid"]
    payment_reference: str
    monzo_me_url: str | None = None
    payment_method: Literal["", "manual", "monzo"] = ""
    paid_at: datetime | None = None


class SessionOut(Schema):
    id: int
    uuid: UUID
    club_slug: str
    club_name: str
    date: date
    start_time: time | None = None
    duration_minutes: int = 120
    court_count: int | None = None
    venue: str
    active: bool
    status: Literal["live", "upcoming", "past"]
    signup_open: bool = True
    max_players: int | None = None
    price: Decimal | None = None
    payments_enabled: bool = False
    session_signups_enabled: bool = False
    club_payments_enabled: bool = False
    monzo_payments_enabled: bool = False
    monzo_webhook_connected: bool = False
    max_courts: int
    player_count: int = 0
    paid_count: int | None = None
    match_count: int = 0
    is_signed_up: bool = False
    viewer_payment: SessionViewerPaymentOut | None = None
    signed_up_players: list[SessionSignedUpPlayerOut] = []
    waitlist_count: int = 0
    viewer_waitlist_position: int | None = None
    waitlist: list[SessionWaitlistPlayerOut] = []


class SessionListOut(Schema):
    items: list[SessionOut]
    total: int
    page: int
    page_size: int
    total_pages: int
    has_next: bool
    has_previous: bool


class SessionCreateIn(Schema):
    venue: str = "Main Hall"
    session_date: date | None = None
    start_time: time | None = None
    duration_minutes: int = 120
    court_count: int | None = None
    active: bool = True
    signup_open: bool = True
    max_players: int | None = None
    price: Decimal | float | int | str | None = None
    initial_courts: int = 0
    save_venue: bool = False


class SessionUpdateIn(Schema):
    venue: str | None = None
    session_date: date | None = None
    start_time: time | None = None
    clear_start_time: bool = False
    duration_minutes: int | None = None
    court_count: int | None = None
    clear_court_count: bool = False
    active: bool | None = None
    signup_open: bool | None = None
    max_players: int | None = None
    clear_max_players: bool = False
    price: Decimal | float | int | str | None = None
    clear_price: bool = False
    save_venue: bool = False


# ---- Live Session State ----


class PlayerBriefOut(Schema):
    id: int
    name: str
    gender: Literal["M", "F"]
    mu: Decimal | None = None
    skill_tier: SkillTier | None = None


class SessionPlayerOut(Schema):
    player_session_id: int
    player_id: int
    name: str
    gender: Literal["M", "F"]
    mu: Decimal | None = None
    skill_tier: SkillTier | None = None
    games_played: int
    games_skipped: int
    pause: bool
    paid: bool


class ActiveMatchOut(Schema):
    id: int
    started_at: datetime
    elapsed_seconds: int
    team1: list[PlayerBriefOut]
    team2: list[PlayerBriefOut]


class CourtOut(Schema):
    id: int
    number: int
    active: bool
    match: ActiveMatchOut | None = None


class UpcomingMatchOut(Schema):
    id: int
    queue_number: int
    value: Decimal
    alternatives_remaining: int
    team1: list[PlayerBriefOut]
    team2: list[PlayerBriefOut]


class PairOut(Schema):
    id: int
    kind: Literal["pair", "gender"]
    player1_session_id: int
    player1_name: str
    player1_gender: Literal["M", "F"]
    player1_skill_tier: SkillTier | None = None
    player2_session_id: int | None = None
    player2_name: str | None = None
    player2_gender: Literal["M", "F"] | None = None
    player2_skill_tier: SkillTier | None = None
    required_gender: Literal["M", "F"] | None = None


class MatchHistoryItemOut(Schema):
    id: int
    court_number: int
    started_at: datetime
    finished_at: datetime | None
    cancelled: bool
    team1: list[PlayerBriefOut]
    team2: list[PlayerBriefOut]
    team1_score: int
    team2_score: int
    winner_team: int | None


class SessionMatchHistoryPageOut(Schema):
    items: list[MatchHistoryItemOut]
    total: int
    page: int
    page_size: int
    total_pages: int
    has_next: bool
    has_previous: bool


class SessionStateOut(Schema):
    session: SessionOut
    is_admin: bool
    is_club_member: bool = False
    has_linked_player: bool = False
    courts: list[CourtOut]
    upcoming_matches: list[UpcomingMatchOut]
    waiting_players: list[SessionPlayerOut]
    paused_players: list[SessionPlayerOut]
    pairs: list[PairOut]
    history: list[MatchHistoryItemOut]
    history_total: int = 0


# ---- Live Session Mutations ----


class AddSessionPlayersIn(Schema):
    player_ids: list[int]


class PausePlayerIn(Schema):
    pause: bool


class StartMatchIn(Schema):
    upcoming_match_id: int | None = None


class FinishMatchIn(Schema):
    team1_score: int
    team2_score: int


class FinishMatchOut(Schema):
    match_id: int
    court_number: int
    team1_score: int
    team2_score: int
    cancelled: bool
    winner_team: int | None


class SwitchPlayersIn(Schema):
    player_out_id: int
    player_in_id: int


class SwitchPlayersOut(Schema):
    swapped_in: Literal["active_match", "upcoming_match"]
    queue_number: int | None = None


class PairCreateIn(Schema):
    player1_session_id: int
    player2_session_id: int | None = None
    required_gender: Literal["M", "F"] | None = None


class GenerateQueueOut(Schema):
    queue_number: int
    generated_count: int
    top_match: UpcomingMatchOut


class RegenerateQueueOut(Schema):
    queue_number: int
    remaining_count: int
    top_match: UpcomingMatchOut | None = None


# ---- Summary, Payments & Player Profile ----


class PlayerSummaryRowOut(Schema):
    rank: int
    player_id: int
    name: str
    gender: Literal["M", "F"]
    skill_tier: SkillTier | None = None
    games: int
    wins: int
    losses: int
    win_rate: float


class SessionSummaryOut(Schema):
    session: SessionOut
    leaderboard: list[PlayerSummaryRowOut]


class PaymentSessionHeaderOut(Schema):
    id: int
    uuid: UUID
    date: date
    venue: str
    price: Decimal | None = None


class PaymentCellOut(Schema):
    session_id: int
    player_session_id: int | None
    paid: bool
    games_played: int
    payment_method: Literal["", "manual", "monzo"] = ""
    payment_reference: str | None = None
    paid_at: datetime | None = None


class PaymentPlayerRowOut(Schema):
    player_id: int
    name: str
    skill_tier: SkillTier | None = None
    sessions_attended: int
    unpaid_sessions: int
    cells: list[PaymentCellOut]


class PaymentReportOut(Schema):
    club_slug: str
    year: int
    month: int
    sessions: list[PaymentSessionHeaderOut]
    players: list[PaymentPlayerRowOut]
    total_players: int = 0
    total_unpaid: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 1
    has_next: bool = False
    has_previous: bool = False


class TogglePaymentOut(Schema):
    player_session_id: int
    paid: bool
    payment_method: Literal["", "manual", "monzo"] = ""
    paid_at: datetime | None = None


class PlayerProfileSummaryOut(Schema):
    id: int
    name: str
    gender: Literal["M", "F"]
    mu: Decimal
    sigma: Decimal
    skill_tier: SkillTier
    games_played: int
    wins: int
    losses: int
    win_rate: float
    recent_mu_delta: Decimal | None = None


class RatingHistoryPointOut(Schema):
    match_id: int
    session_id: int
    session_uuid: UUID
    session_date: date
    session_venue: str
    played_at: datetime
    mu_before: Decimal
    mu_after: Decimal
    mu_delta: Decimal
    won: bool | None = None


class SessionRatingHistoryPointOut(Schema):
    session_id: int
    session_uuid: UUID
    session_date: date
    session_venue: str
    games: int
    mu_start: Decimal
    mu_end: Decimal
    mu_delta: Decimal


class PlayerMatchHistoryItemOut(Schema):
    match_id: int
    session_id: int
    session_uuid: UUID
    session_date: date
    session_venue: str
    court_number: int
    started_at: datetime
    finished_at: datetime | None = None
    cancelled: bool
    player_team: Literal[1, 2]
    outcome: Literal["win", "loss", "draw", "cancelled"]
    team1: list[PlayerBriefOut]
    team2: list[PlayerBriefOut]
    team1_score: int
    team2_score: int
    mu_before: Decimal | None = None
    mu_after: Decimal | None = None
    mu_delta: Decimal | None = None


class PlayerMatchHistoryPageOut(Schema):
    items: list[PlayerMatchHistoryItemOut]
    total: int
    page: int
    page_size: int
    total_pages: int
    has_next: bool
    has_previous: bool


class PlayerProfileOut(Schema):
    club_slug: str
    is_admin: bool
    has_linked_player: bool
    linked_player_id: int | None = None
    player: PlayerProfileSummaryOut | None = None
    rating_history: list[RatingHistoryPointOut] = []
    session_rating_history: list[SessionRatingHistoryPointOut] = []
    matches: PlayerMatchHistoryPageOut
