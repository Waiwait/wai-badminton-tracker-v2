import calendar
import math
from collections import defaultdict
from collections.abc import Sequence
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.db import transaction
from django.db.models import Count, Exists, F, Max, OuterRef, Q
from django.utils import timezone
from ninja.errors import HttpError

from accounts.models import Account, Club, ClubMembership
from accounts.permissions import is_club_admin
from engine import (
    FEMALE_SKILL_ADJUSTMENT,
    MatchmakingWeights,
    PlayerCandidate,
    PlayerRating,
    generate_matches,
    is_cancelled_game,
    rate_match,
)

from .models import (
    Court,
    GenderPair,
    Match,
    MatchParticipant,
    MatchTeam,
    Pair,
    Player,
    PlayerSession,
    Session,
    SessionPaymentCredit,
    SessionWaitlistEntry,
    UpcomingMatch,
)
from .monzo import build_monzo_me_url, build_payment_reference, ensure_payment_reference
from .schemas import (
    ActiveMatchOut,
    CourtOut,
    FinishMatchOut,
    GenerateQueueOut,
    InactivePlayerOut,
    InactivePlayersPreviewOut,
    MatchHistoryItemOut,
    PairOut,
    PaymentCellOut,
    PaymentPlayerRowOut,
    PaymentReportOut,
    PaymentSessionHeaderOut,
    PlayerBriefOut,
    PlayerMatchHistoryItemOut,
    PlayerMatchHistoryPageOut,
    PlayerProfileOut,
    PlayerProfileSummaryOut,
    PlayerSummaryRowOut,
    RatingHistoryPointOut,
    RegenerateQueueOut,
    RemoveInactivePlayersOut,
    ResetSigmaOut,
    SessionMatchHistoryPageOut,
    SessionOut,
    SessionPlayerOut,
    SessionRatingHistoryPointOut,
    SessionSignedUpPlayerOut,
    SessionStateOut,
    SessionSummaryOut,
    SessionViewerPaymentOut,
    SessionWaitlistPlayerOut,
    SkillTier,
    SwitchPlayersOut,
    TransferCandidateOut,
    UpcomingMatchOut,
)

FEMALE_SKILL_TIER_ADJUSTMENT = Decimal(f"{FEMALE_SKILL_ADJUSTMENT:.2f}")
SESSION_STATE_HISTORY_LIMIT = 50


def compute_skill_tiers_from_pairs(
    player_mus: Sequence[tuple[int, Decimal]],
) -> dict[int, SkillTier]:
    """
    Compute opaque club-relative skill tiers from ``(player_id, mu)`` pairs.

    Thresholds are cumulative from the top of the club:
    - Top 5% -> ``black_diamond``
    - Next 10% (top 15%) -> ``black``
    - Next 20% (top 35%) -> ``red``
    - Next 30% (top 65%) -> ``blue``
    - Remainder (bottom 35%) -> ``green``

    Tied ``mu`` values share the inclusive bottom-of-tie rank so equal ratings
    receive the same tier and unrated clubs don't artificially inflate tiers.
    """
    total = len(player_mus)
    if total == 0:
        return {}

    by_mu: dict[Decimal, list[int]] = defaultdict(list)
    for player_id, mu in player_mus:
        by_mu[mu].append(player_id)

    tiers: dict[int, SkillTier] = {}
    cumulative = 0
    for mu in sorted(by_mu.keys(), reverse=True):
        ids = by_mu[mu]
        cumulative += len(ids)
        scaled = cumulative * 100
        if scaled <= 5 * total:
            tier: SkillTier = "black_diamond"
        elif scaled <= 15 * total:
            tier = "black"
        elif scaled <= 35 * total:
            tier = "red"
        elif scaled <= 65 * total:
            tier = "blue"
        else:
            tier = "green"
        for pid in ids:
            tiers[pid] = tier
    return tiers


def compute_club_skill_tiers(club_id: int) -> dict[int, SkillTier]:
    """
    Return a ``player_id -> SkillTier`` mapping across all active members of a club.

    Applies the same hidden +6.00 adjustment for female players used in matchmaking
    so club-relative skill tiers reflect comparable playing skill across genders
    without changing stored OpenSkill ratings.
    """
    rows = [
        (pid, mu + FEMALE_SKILL_TIER_ADJUSTMENT if gender == Player.Gender.FEMALE else mu)
        for pid, mu, gender in Player.objects.filter(club_id=club_id, archived=False).values_list(
            "id", "mu", "gender"
        )
    ]
    return compute_skill_tiers_from_pairs(rows)


def get_club_today(club: Club) -> date:
    try:
        tz = ZoneInfo(club.timezone)
    except (ZoneInfoNotFoundError, KeyError, ValueError):
        return timezone.localdate()
    return timezone.now().astimezone(tz).date()


def get_session_status(
    session: Session,
    *,
    club_today: date | None = None,
) -> Literal["live", "upcoming", "past"]:
    if session.active:
        return "live"
    today = club_today if club_today is not None else get_club_today(session.club)
    if session.ended_at is not None or session.date < today:
        return "past"
    return "upcoming"


def _build_viewer_payment(
    session: Session,
    ps: PlayerSession | None,
) -> SessionViewerPaymentOut | None:
    if ps is None:
        return None
    club = session.club
    if not club.payments_enabled or not club.monzo_payments_enabled:
        return None
    if not session.payments_enabled:
        return None
    if session.price is None or session.price <= Decimal("0.00"):
        return None

    reference = ensure_payment_reference(ps)
    if ps.paid:
        return SessionViewerPaymentOut(
            player_session_id=ps.id,
            amount=session.price,
            currency="GBP",
            status="paid",
            payment_reference=reference,
            monzo_me_url=None,
            payment_method=ps.payment_method,  # type: ignore[arg-type]
            paid_at=ps.paid_at,
        )

    monzo_url = (
        build_monzo_me_url(club.monzo_username, session.price, reference)
        if club.monzo_username
        else None
    )
    return SessionViewerPaymentOut(
        player_session_id=ps.id,
        amount=session.price,
        currency="GBP",
        status="pending",
        payment_reference=reference,
        monzo_me_url=monzo_url,
        payment_method="",
        paid_at=None,
    )


def serialize_session(
    session: Session,
    *,
    viewer_player_id: int | None = None,
    is_admin: bool = False,
    club_today: date | None = None,
    prefetched_player_sessions: list[PlayerSession] | None = None,
    include_roster: bool = True,
    viewer_player_session: PlayerSession | None = None,
    skill_tiers: dict[int, SkillTier] | None = None,
    prefetched_waitlist: list[SessionWaitlistEntry] | None = None,
) -> SessionOut:
    signed_up_players: list[SessionSignedUpPlayerOut] = []
    waitlist_out: list[SessionWaitlistPlayerOut] = []
    waitlist_count = 0
    viewer_waitlist_position: int | None = None
    paid_count: int | None = None

    if include_roster:
        if prefetched_player_sessions is not None:
            player_sessions = prefetched_player_sessions
        elif (
            hasattr(session, "_prefetched_objects_cache")
            and "player_sessions" in session._prefetched_objects_cache
        ):
            player_sessions = list(session._prefetched_objects_cache["player_sessions"])
        else:
            player_sessions = list(
                PlayerSession.objects.filter(session=session)
                .select_related("player")
                .order_by("player__name")
            )

        tiers = (
            skill_tiers
            if skill_tiers is not None
            else (compute_club_skill_tiers(session.club_id) if player_sessions else {})
        )
        player_sessions_sorted = sorted(player_sessions, key=lambda ps: ps.player.name.lower())
        signed_up_players = [
            SessionSignedUpPlayerOut(
                player_id=ps.player_id,
                name=ps.player.name,
                gender=ps.player.gender,  # type: ignore[arg-type]
                skill_tier=tiers.get(ps.player_id),
                player_session_id=ps.id if is_admin else None,
                paid=ps.paid if is_admin else None,
                payment_method=ps.payment_method if is_admin else None,  # type: ignore[arg-type]
            )
            for ps in player_sessions_sorted
        ]
        viewer_ps = (
            next((ps for ps in player_sessions_sorted if ps.player_id == viewer_player_id), None)
            if viewer_player_id is not None
            else None
        )
        player_count = len(signed_up_players)
        waitlist_entries = (
            prefetched_waitlist
            if prefetched_waitlist is not None
            else list(
                SessionWaitlistEntry.objects.filter(session=session).select_related("player")
            )
        )
        for idx, entry in enumerate(waitlist_entries, start=1):
            waitlist_out.append(
                SessionWaitlistPlayerOut(
                    player_id=entry.player_id,
                    name=entry.player.name,
                    gender=entry.player.gender,  # type: ignore[arg-type]
                    skill_tier=tiers.get(entry.player_id),
                    position=idx,
                )
            )
            if entry.player_id == viewer_player_id:
                viewer_waitlist_position = idx
        waitlist_count = len(waitlist_out)
        if is_admin and session.payments_enabled:
            paid_count = sum(1 for ps in player_sessions_sorted if ps.paid)
    else:
        viewer_ps = viewer_player_session
        annotated_count = getattr(session, "player_count", None)
        player_count = (
            int(annotated_count)
            if annotated_count is not None
            else PlayerSession.objects.filter(session=session).count()
        )

    is_signed_up = viewer_ps is not None
    viewer_payment = _build_viewer_payment(session, viewer_ps)

    return SessionOut(
        id=session.id,
        uuid=session.uuid,
        club_slug=session.club.slug,
        club_name=session.club.name,
        date=session.date,
        start_time=session.start_time,
        duration_minutes=session.duration_minutes,
        court_count=session.court_count,
        venue=session.venue,
        active=session.active,
        status=get_session_status(session, club_today=club_today),
        signup_open=session.signup_open,
        max_players=session.max_players,
        price=session.price,
        payments_enabled=bool(session.payments_enabled),
        session_signups_enabled=bool(session.club.session_signups_enabled),
        club_payments_enabled=bool(session.club.payments_enabled),
        monzo_payments_enabled=bool(
            session.club.payments_enabled and session.club.monzo_payments_enabled
        ),
        monzo_webhook_connected=bool(
            session.club.monzo_webhook_id or session.club.monzo_last_webhook_at
        ),
        max_courts=session.club.max_courts,
        player_count=player_count,
        paid_count=paid_count,
        match_count=getattr(session, "match_count", 0) or 0,
        is_signed_up=is_signed_up,
        viewer_payment=viewer_payment,
        signed_up_players=signed_up_players,
        waitlist_count=waitlist_count,
        viewer_waitlist_position=viewer_waitlist_position,
        waitlist=waitlist_out,
    )


def _brief_player(
    player: Player,
    *,
    include_ratings: bool,
    skill_tiers: dict[int, SkillTier] | None = None,
) -> PlayerBriefOut:
    return PlayerBriefOut(
        id=player.id,
        name=player.name,
        gender=player.gender,  # type: ignore[arg-type]
        mu=player.mu if include_ratings else None,
        skill_tier=skill_tiers.get(player.id) if skill_tiers is not None else None,
    )


def _top_upcoming_by_queue(session: Session) -> list[tuple[UpcomingMatch, int]]:
    """
    Return the highest-value UpcomingMatch for each queue_number along with
    the total number of candidates in that queue slot.
    """
    rows = list(UpcomingMatch.objects.filter(session=session).order_by("queue_number", "-value", "id"))
    grouped: dict[int, list[UpcomingMatch]] = defaultdict(list)
    for row in rows:
        grouped[row.queue_number].append(row)

    result: list[tuple[UpcomingMatch, int]] = []
    for queue_number in sorted(grouped.keys()):
        bucket = grouped[queue_number]
        result.append((bucket[0], len(bucket)))
    return result


def _serialize_upcoming_match(
    upcoming: UpcomingMatch,
    alternatives_remaining: int,
    players_by_id: dict[int, Player],
    *,
    include_ratings: bool,
    skill_tiers: dict[int, SkillTier] | None = None,
) -> UpcomingMatchOut | None:
    t1_ids = list(upcoming.team1_player_ids)
    t2_ids = list(upcoming.team2_player_ids)
    if any(pid not in players_by_id for pid in (*t1_ids, *t2_ids)):
        return None
    return UpcomingMatchOut(
        id=upcoming.id,
        queue_number=upcoming.queue_number,
        value=upcoming.value,
        alternatives_remaining=alternatives_remaining,
        team1=[
            _brief_player(
                players_by_id[pid],
                include_ratings=include_ratings,
                skill_tiers=skill_tiers,
            )
            for pid in t1_ids
        ],
        team2=[
            _brief_player(
                players_by_id[pid],
                include_ratings=include_ratings,
                skill_tiers=skill_tiers,
            )
            for pid in t2_ids
        ],
    )


def _active_match_player_ids(session: Session) -> set[int]:
    return set(
        MatchParticipant.objects.filter(
            match_team__match__court__session=session,
            match_team__match__finished=False,
        ).values_list("player_id", flat=True)
    )


def build_session_state(
    session: Session,
    *,
    is_admin: bool,
    is_club_member: bool = False,
    viewer_player_id: int | None = None,
) -> SessionStateOut:
    now = timezone.now()
    skill_tiers = compute_club_skill_tiers(session.club_id)

    # Load all courts + their unfinished matches in minimal queries
    courts = list(session.courts.all().order_by("number"))
    active_matches = (
        Match.objects.filter(court__session=session, finished=False)
        .prefetch_related("teams__participants__player")
        .select_related("court")
    )
    active_match_by_court: dict[int, Match] = {m.court_id: m for m in active_matches}

    in_match_ids: set[int] = set()
    courts_out: list[CourtOut] = []
    for court in courts:
        match = active_match_by_court.get(court.id)
        match_out: ActiveMatchOut | None = None
        if match is not None:
            team1_players: list[PlayerBriefOut] = []
            team2_players: list[PlayerBriefOut] = []
            for team in match.teams.all():
                briefs = []
                for participant in team.participants.all():
                    in_match_ids.add(participant.player_id)
                    briefs.append(
                        _brief_player(
                            participant.player,
                            include_ratings=is_admin,
                            skill_tiers=skill_tiers,
                        )
                    )
                if team.team_number == 1:
                    team1_players = briefs
                else:
                    team2_players = briefs

            elapsed = max(0, int((now - match.started_at).total_seconds()))
            match_out = ActiveMatchOut(
                id=match.id,
                started_at=match.started_at,
                elapsed_seconds=elapsed,
                team1=team1_players,
                team2=team2_players,
            )

        courts_out.append(
            CourtOut(
                id=court.id,
                number=court.number,
                active=court.active,
                match=match_out,
            )
        )

    # Upcoming queue
    top_upcoming = _top_upcoming_by_queue(session)
    queued_player_ids: set[int] = set()
    for upcoming, _ in top_upcoming:
        queued_player_ids.update(upcoming.team1_player_ids)
        queued_player_ids.update(upcoming.team2_player_ids)

    queued_players_map = (
        {p.id: p for p in Player.objects.filter(id__in=queued_player_ids)}
        if queued_player_ids
        else {}
    )

    upcoming_out: list[UpcomingMatchOut] = []
    for upcoming, count in top_upcoming:
        serialized = _serialize_upcoming_match(
            upcoming,
            count,
            queued_players_map,
            include_ratings=is_admin,
            skill_tiers=skill_tiers,
        )
        if serialized is not None:
            upcoming_out.append(serialized)

    # Session players split into waiting vs paused (excluding active & queued players from waiting)
    player_sessions = list(
        PlayerSession.objects.filter(session=session)
        .select_related("player")
        .order_by("player__name")
    )
    waiting_out: list[SessionPlayerOut] = []
    paused_out: list[SessionPlayerOut] = []

    for ps in player_sessions:
        item = SessionPlayerOut(
            player_session_id=ps.id,
            player_id=ps.player_id,
            name=ps.player.name,
            gender=ps.player.gender,  # type: ignore[arg-type]
            mu=ps.player.mu if is_admin else None,
            skill_tier=skill_tiers.get(ps.player_id),
            games_played=ps.games_played,
            games_skipped=ps.games_skipped,
            pause=ps.pause,
            paid=ps.paid if is_admin else False,
        )
        if ps.pause:
            paused_out.append(item)
        elif ps.player_id not in in_match_ids and ps.player_id not in queued_player_ids:
            waiting_out.append(item)

    # Pairs & GenderPairs
    pairs_out: list[PairOut] = []
    for pair in Pair.objects.filter(session=session).select_related(
        "player1_session__player", "player2_session__player"
    ):
        p1 = pair.player1_session.player
        p2 = pair.player2_session.player
        pairs_out.append(
            PairOut(
                id=pair.id,
                kind="pair",
                player1_session_id=pair.player1_session_id,
                player1_name=p1.name,
                player1_gender=p1.gender,  # type: ignore[arg-type]
                player1_skill_tier=skill_tiers.get(p1.id),
                player2_session_id=pair.player2_session_id,
                player2_name=p2.name,
                player2_gender=p2.gender,  # type: ignore[arg-type]
                player2_skill_tier=skill_tiers.get(p2.id),
            )
        )
    for gpair in GenderPair.objects.filter(session=session).select_related(
        "player_session__player"
    ):
        p1 = gpair.player_session.player
        pairs_out.append(
            PairOut(
                id=gpair.id,
                kind="gender",
                player1_session_id=gpair.player_session_id,
                player1_name=p1.name,
                player1_gender=p1.gender,  # type: ignore[arg-type]
                player1_skill_tier=skill_tiers.get(p1.id),
                required_gender=gpair.gender,  # type: ignore[arg-type]
            )
        )

    # Finished match history (zero N+1, capped for live polling responsiveness)
    finished_base_qs = Match.objects.filter(court__session=session, finished=True).order_by("-id")
    history_total = finished_base_qs.count()
    finished_matches = list(
        finished_base_qs.select_related("court")
        .prefetch_related("teams__participants__player")[:SESSION_STATE_HISTORY_LIMIT]
    )
    history_out = _serialize_match_history_items(finished_matches, skill_tiers=skill_tiers)

    return SessionStateOut(
        session=serialize_session(
            session,
            viewer_player_id=viewer_player_id,
            is_admin=is_admin,
            prefetched_player_sessions=player_sessions,
            skill_tiers=skill_tiers,
        ),
        is_admin=is_admin,
        is_club_member=is_club_member,
        has_linked_player=viewer_player_id is not None,
        courts=courts_out,
        upcoming_matches=upcoming_out,
        waiting_players=waiting_out,
        paused_players=paused_out,
        pairs=pairs_out,
        history=history_out,
        history_total=history_total,
    )


def _serialize_match_history_items(
    matches: Sequence[Match],
    *,
    skill_tiers: dict[int, SkillTier] | None = None,
) -> list[MatchHistoryItemOut]:
    items: list[MatchHistoryItemOut] = []
    for match in matches:
        teams = list(match.teams.all())
        if len(teams) != 2:
            continue
        t1 = teams[0] if teams[0].team_number == 1 else teams[1]
        t2 = teams[1] if teams[1].team_number == 2 else teams[0]
        winner_team = 1 if t1.is_winner else (2 if t2.is_winner else None)
        items.append(
            MatchHistoryItemOut(
                id=match.id,
                court_number=match.court.number,
                started_at=match.started_at,
                finished_at=match.finished_at,
                cancelled=match.cancelled,
                team1=[
                    _brief_player(p.player, include_ratings=False, skill_tiers=skill_tiers)
                    for p in t1.participants.all()
                ],
                team2=[
                    _brief_player(p.player, include_ratings=False, skill_tiers=skill_tiers)
                    for p in t2.participants.all()
                ],
                team1_score=t1.score,
                team2_score=t2.score,
                winner_team=winner_team,
            )
        )
    return items


def build_session_match_history_page(
    session: Session,
    *,
    page: int = 1,
    page_size: int = 25,
) -> SessionMatchHistoryPageOut:
    """Return a paginated list of finished matches for a session (most recent first)."""
    bounded_page = max(1, page)
    bounded_size = max(1, min(page_size, 50))

    base_qs = Match.objects.filter(court__session=session, finished=True).order_by("-id")
    total = base_qs.count()
    total_pages = max(1, math.ceil(total / bounded_size))
    effective_page = min(bounded_page, total_pages)
    offset = (effective_page - 1) * bounded_size

    page_matches = list(
        base_qs.select_related("court").prefetch_related("teams__participants__player")[
            offset : offset + bounded_size
        ]
    )
    skill_tiers = compute_club_skill_tiers(session.club_id) if page_matches else {}
    items = _serialize_match_history_items(page_matches, skill_tiers=skill_tiers)

    return SessionMatchHistoryPageOut(
        items=items,
        total=total,
        page=effective_page,
        page_size=bounded_size,
        total_pages=total_pages,
        has_next=effective_page < total_pages,
        has_previous=effective_page > 1,
    )


def _ensure_player_removable_from_session(
    session: Session,
    ps: PlayerSession,
    *,
    self_service: bool,
    allow_paid: bool = False,
) -> None:
    if self_service and not allow_paid and session.payments_enabled and ps.paid:
        raise HttpError(
            409,
            "You have already paid for this session and cannot cancel your sign-up online. "
            "Ask a club admin for help.",
        )

    if ps.games_played > 0:
        if self_service:
            raise HttpError(
                409,
                "You have already played in this session and cannot cancel your sign-up. "
                "Ask a club admin to pause you instead.",
            )
        raise HttpError(
            409,
            "Cannot remove a player who has already played in this session. Pause them instead.",
        )

    if ps.player_id in _active_match_player_ids(session):
        if self_service:
            raise HttpError(
                409,
                "You are currently in an active match. Ask a club admin to swap or pause you.",
            )
        raise HttpError(409, "Cannot remove a player who is currently in an active match.")

    for top_match, _ in _top_upcoming_by_queue(session):
        if (
            ps.player_id in top_match.team1_player_ids
            or ps.player_id in top_match.team2_player_ids
        ):
            if self_service:
                raise HttpError(
                    409,
                    "You are currently queued for an upcoming match. "
                    "Ask a club admin to swap or pause you.",
                )
            raise HttpError(409, "Cannot remove a player who is currently in an upcoming match.")


def _save_payment_credit(
    session: Session,
    player: Player,
    *,
    payment_method: str,
    paid_at,
    monzo_transaction_id: str = "",
    source_payment_reference: str = "",
    transferred_from: Player | None = None,
) -> SessionPaymentCredit:
    credit, _ = SessionPaymentCredit.objects.update_or_create(
        session=session,
        player=player,
        defaults={
            "payment_method": payment_method,
            "paid_at": paid_at,
            "monzo_transaction_id": monzo_transaction_id,
            "source_payment_reference": source_payment_reference,
            "transferred_from": transferred_from,
        },
    )
    return credit


def apply_payment_credit_if_any(session: Session, ps: PlayerSession) -> bool:
    """Apply an existing SessionPaymentCredit to an unpaid PlayerSession if one exists."""
    if not session.payments_enabled or ps.paid:
        return False
    credit = SessionPaymentCredit.objects.filter(
        session=session, player_id=ps.player_id
    ).first()
    if credit is None:
        return False
    ps.paid = True
    ps.paid_at = credit.paid_at
    ps.payment_method = credit.payment_method
    ps.monzo_transaction_id = credit.monzo_transaction_id
    ps.save(update_fields=["paid", "paid_at", "payment_method", "monzo_transaction_id"])
    return True


def _create_session_signup(session: Session, player: Player) -> PlayerSession:
    """Create the PlayerSession row for a confirmed spot (caller holds the session lock)."""
    credit = (
        SessionPaymentCredit.objects.filter(session=session, player=player).first()
        if session.payments_enabled
        else None
    )
    if credit is not None:
        ps = PlayerSession.objects.create(
            session=session,
            player=player,
            pause=True,
            paid=True,
            paid_at=credit.paid_at,
            payment_method=credit.payment_method,
            monzo_transaction_id=credit.monzo_transaction_id,
        )
    else:
        ps = PlayerSession.objects.create(
            session=session,
            player=player,
            pause=True,
            paid=not session.payments_enabled,
        )
    if (
        session.payments_enabled
        and session.club.payments_enabled
        and session.club.monzo_payments_enabled
    ):
        ensure_payment_reference(ps)
    return ps


def _session_is_full(session: Session) -> bool:
    if session.max_players is None:
        return False
    return PlayerSession.objects.filter(session=session).count() >= session.max_players


def promote_waitlist(session: Session) -> list[int]:
    """Fill any free spots from the queue, in order. Returns promoted player ids."""
    promoted: list[int] = []
    entries = SessionWaitlistEntry.objects.filter(session=session).select_related("player")
    for entry in list(entries):
        if _session_is_full(session):
            break
        player = entry.player
        already_in = PlayerSession.objects.filter(session=session, player=player).exists()
        entry.delete()
        if already_in or player.archived:
            continue
        _create_session_signup(session, player)
        promoted.append(player.id)
    return promoted


def _viewer_player_or_400(session: Session, account: Account, message: str) -> Player:
    player = Player.objects.filter(club=session.club, account=account, archived=False).first()
    if player is None:
        raise HttpError(400, message)
    return player


def signup_for_session_service(session: Session, account: Account) -> SessionOut:
    with transaction.atomic():
        locked_session = Session.objects.select_for_update().select_related("club").get(
            pk=session.pk
        )
        if not locked_session.club.session_signups_enabled:
            raise HttpError(400, "Session sign-ups are not enabled for this club.")

        player = _viewer_player_or_400(
            locked_session,
            account,
            "Your account is not linked to a player profile in this club yet. "
            "Ask a club admin to link your account in Members.",
        )

        if get_session_status(locked_session) == "past":
            raise HttpError(400, "Cannot sign up for a past or ended session.")
        if not locked_session.signup_open:
            raise HttpError(400, "Sign-ups are closed for this session.")

        if PlayerSession.objects.filter(session=locked_session, player=player).exists():
            raise HttpError(409, "You are already signed up for this session.")
        if SessionWaitlistEntry.objects.filter(session=locked_session, player=player).exists():
            raise HttpError(409, "You are already in the queue for this session.")

        # Make sure any free spots go to people already queued before us.
        promote_waitlist(locked_session)
        if _session_is_full(locked_session) or SessionWaitlistEntry.objects.filter(
            session=locked_session
        ).exists():
            SessionWaitlistEntry.objects.create(session=locked_session, player=player)
        else:
            _create_session_signup(locked_session, player)
        return serialize_session(
            locked_session,
            viewer_player_id=player.id,
            is_admin=is_club_admin(account, locked_session.club),
        )


def cancel_session_signup_service(session: Session, account: Account) -> SessionOut:
    with transaction.atomic():
        locked_session = Session.objects.select_for_update().select_related("club").get(
            pk=session.pk
        )
        if not locked_session.club.session_signups_enabled:
            raise HttpError(400, "Session sign-ups are not enabled for this club.")

        player = _viewer_player_or_400(
            locked_session,
            account,
            "Your account is not linked to a player profile in this club yet.",
        )

        if get_session_status(locked_session) == "past":
            raise HttpError(400, "Cannot cancel sign-up for a past or ended session.")

        # Leaving the queue is always allowed.
        queued = SessionWaitlistEntry.objects.filter(session=locked_session, player=player)
        if queued.exists():
            queued.delete()
            return serialize_session(
                locked_session,
                viewer_player_id=player.id,
                is_admin=is_club_admin(account, locked_session.club),
            )

        if not locked_session.signup_open:
            raise HttpError(
                400,
                "Sign-ups are closed for this session. Contact a club admin to make changes.",
            )

        ps = PlayerSession.objects.filter(session=locked_session, player=player).first()
        if ps is None:
            raise HttpError(404, "You are not signed up for this session.")

        _ensure_player_removable_from_session(locked_session, ps, self_service=True)
        ps.delete()
        promote_waitlist(locked_session)
        return serialize_session(
            locked_session,
            viewer_player_id=player.id,
            is_admin=is_club_admin(account, locked_session.club),
        )


def remove_player_from_session_service(session: Session, player_id: int) -> None:
    with transaction.atomic():
        locked_session = Session.objects.select_for_update().select_related("club").get(
            pk=session.pk
        )
        ps = (
            PlayerSession.objects.select_related("player")
            .filter(session=locked_session, player_id=player_id)
            .first()
        )
        if ps is None:
            raise HttpError(404, "Player is not in this session.")

        _ensure_player_removable_from_session(locked_session, ps, self_service=False)
        if locked_session.payments_enabled and ps.paid:
            _save_payment_credit(
                locked_session,
                ps.player,
                payment_method=ps.payment_method,
                paid_at=ps.paid_at,
                monzo_transaction_id=ps.monzo_transaction_id,
                source_payment_reference=ps.payment_reference or "",
            )
        ps.delete()
        promote_waitlist(locked_session)


def list_transfer_candidates(session: Session, account: Account) -> list[TransferCandidateOut]:
    """Club players who could receive the viewer's spot. Queued players come first, in order."""
    viewer = _viewer_player_or_400(
        session, account, "Your account is not linked to a player profile in this club yet."
    )
    in_session = set(
        PlayerSession.objects.filter(session=session).values_list("player_id", flat=True)
    )
    waitlist_positions = {
        pid: idx
        for idx, pid in enumerate(
            SessionWaitlistEntry.objects.filter(session=session).values_list(
                "player_id", flat=True
            ),
            start=1,
        )
    }
    tiers = compute_club_skill_tiers(session.club_id)
    players = Player.objects.filter(club=session.club, archived=False).exclude(
        id__in=in_session | {viewer.id}
    )
    out = [
        TransferCandidateOut(
            player_id=p.id,
            name=p.name,
            gender=p.gender,  # type: ignore[arg-type]
            skill_tier=tiers.get(p.id),
            waitlist_position=waitlist_positions.get(p.id),
        )
        for p in players
    ]
    out.sort(
        key=lambda c: (
            c.waitlist_position is None,
            c.waitlist_position or 0,
            c.name.lower(),
        )
    )
    return out


def transfer_session_spot_service(
    session: Session, account: Account, to_player_id: int
) -> SessionOut:
    with transaction.atomic():
        locked_session = Session.objects.select_for_update().select_related("club").get(
            pk=session.pk
        )
        if not locked_session.club.session_signups_enabled:
            raise HttpError(400, "Session sign-ups are not enabled for this club.")
        viewer = _viewer_player_or_400(
            locked_session,
            account,
            "Your account is not linked to a player profile in this club yet.",
        )
        if get_session_status(locked_session) == "past":
            raise HttpError(400, "Cannot transfer a spot in a past or ended session.")

        ps = PlayerSession.objects.filter(session=locked_session, player=viewer).first()
        if ps is None:
            raise HttpError(404, "You don't have a spot in this session to transfer.")
        if to_player_id == viewer.id:
            raise HttpError(400, "You can't transfer your spot to yourself.")

        target = Player.objects.filter(
            id=to_player_id, club=locked_session.club, archived=False
        ).first()
        if target is None:
            raise HttpError(404, "That player is not in this club.")
        if PlayerSession.objects.filter(session=locked_session, player=target).exists():
            raise HttpError(409, f"{target.name} already has a spot in this session.")

        _ensure_player_removable_from_session(
            locked_session, ps, self_service=True, allow_paid=True
        )

        # The spot (and any paid entitlement) moves to the recipient; the recipient leaves the queue.
        SessionWaitlistEntry.objects.filter(session=locked_session, player=target).delete()
        original_ref = ps.payment_reference or ""

        # Original payer gives up any payment credit for this session.
        SessionPaymentCredit.objects.filter(session=locked_session, player=viewer).delete()

        update_fields = ["player"]
        ps.player = target

        if locked_session.payments_enabled:
            if ps.paid:
                _save_payment_credit(
                    locked_session,
                    target,
                    payment_method=ps.payment_method,
                    paid_at=ps.paid_at,
                    monzo_transaction_id=ps.monzo_transaction_id,
                    source_payment_reference=original_ref,
                    transferred_from=viewer,
                )
            else:
                target_credit = SessionPaymentCredit.objects.filter(
                    session=locked_session, player=target
                ).first()
                if target_credit is not None:
                    ps.paid = True
                    ps.paid_at = target_credit.paid_at
                    ps.payment_method = target_credit.payment_method
                    ps.monzo_transaction_id = target_credit.monzo_transaction_id
                    update_fields.extend(
                        ["paid", "paid_at", "payment_method", "monzo_transaction_id"]
                    )

        # Update deterministic payment reference to the recipient so the original player's
        # reference is freed if they sign up again later.
        monzo_enabled = (
            locked_session.payments_enabled
            and locked_session.club.payments_enabled
            and locked_session.club.monzo_payments_enabled
        )
        if original_ref or monzo_enabled:
            ps.payment_reference = build_payment_reference(
                locked_session.id, target.id, target.name
            )
            update_fields.append("payment_reference")

        ps.save(update_fields=update_fields)
        return serialize_session(
            locked_session,
            viewer_player_id=viewer.id,
            is_admin=is_club_admin(account, locked_session.club),
        )


def _played_history_for_session(
    session: Session,
) -> tuple[dict[int, dict[int, int]], dict[int, dict[int, int]]]:
    """Compute teammate and opponent counts from non-cancelled matches in the session."""
    matches = (
        Match.objects.filter(court__session=session, cancelled=False)
        .prefetch_related("teams__participants")
    )
    played_with: dict[int, dict[int, int]] = defaultdict(lambda: defaultdict(int))
    played_against: dict[int, dict[int, int]] = defaultdict(lambda: defaultdict(int))

    for match in matches:
        teams = list(match.teams.all())
        if len(teams) != 2:
            continue
        t1_ids = [p.player_id for p in teams[0].participants.all()]
        t2_ids = [p.player_id for p in teams[1].participants.all()]

        for team_ids in (t1_ids, t2_ids):
            for i in range(len(team_ids)):
                for j in range(i + 1, len(team_ids)):
                    a, b = team_ids[i], team_ids[j]
                    played_with[a][b] += 1
                    played_with[b][a] += 1

        for a in t1_ids:
            for b in t2_ids:
                played_against[a][b] += 1
                played_against[b][a] += 1

    return played_with, played_against


def generate_queue_candidates(session: Session, queue_number: int) -> GenerateQueueOut:
    if queue_number < 0:
        raise HttpError(400, "queue_number must be non-negative.")

    with transaction.atomic():
        # Clear any existing candidates for the target slot, and lock other slots to their top pick
        UpcomingMatch.objects.filter(session=session, queue_number=queue_number).delete()

        other_top = _top_upcoming_by_queue(session)
        queued_in_other_slots: set[int] = set()
        for top_match, _ in other_top:
            UpcomingMatch.objects.filter(
                session=session,
                queue_number=top_match.queue_number,
            ).exclude(id=top_match.id).delete()
            queued_in_other_slots.update(top_match.team1_player_ids)
            queued_in_other_slots.update(top_match.team2_player_ids)

        in_match_ids = _active_match_player_ids(session)
        excluded_ids = in_match_ids | queued_in_other_slots

        waiting_sessions = list(
            PlayerSession.objects.filter(session=session, pause=False)
            .exclude(player_id__in=excluded_ids)
            .select_related("player")
            .order_by("player_id")
        )

        if len(waiting_sessions) < 4:
            raise HttpError(400, "Need at least 4 waiting players to generate an upcoming match.")

        played_with, played_against = _played_history_for_session(session)

        partners: dict[int, int] = {}
        for p1_id, p2_id in Pair.objects.filter(session=session).values_list(
            "player1_session__player_id",
            "player2_session__player_id",
        ):
            partners[p1_id] = p2_id
            partners[p2_id] = p1_id

        gender_reqs: dict[int, str] = dict(
            GenderPair.objects.filter(session=session).values_list(
                "player_session__player_id",
                "gender",
            )
        )

        candidates = [
            PlayerCandidate(
                id=ps.player_id,
                name=ps.player.name,
                gender=ps.player.gender,  # type: ignore[arg-type]
                mu=float(ps.player.mu),
                sigma=float(ps.player.sigma),
                games_played=ps.games_played,
                games_skipped=ps.games_skipped,
                played_with=dict(played_with[ps.player_id]),
                played_against=dict(played_against[ps.player_id]),
                partner_id=partners.get(ps.player_id),
                required_gender=gender_reqs.get(ps.player_id),  # type: ignore[arg-type]
            )
            for ps in waiting_sessions
        ]

        club = session.club
        weights = MatchmakingWeights(
            games_played=club.games_played_weight,
            fairness=club.fairness_weight,
            played_with=club.played_with_weight,
            played_against=club.played_against_weight,
            gender=club.gender_weight,
            skill_difference=club.skill_difference_weight,
        )

        generated = generate_matches(candidates, weights=weights)
        if not generated:
            raise HttpError(
                400,
                "No valid matches can be generated with current pair/gender constraints.",
            )

        created_rows = UpcomingMatch.objects.bulk_create(
            [
                UpcomingMatch(
                    session=session,
                    value=Decimal(str(match.score)),
                    team1_player_ids=list(match.team1),
                    team2_player_ids=list(match.team2),
                    queue_number=queue_number,
                )
                for match in generated
            ]
        )

        top_row = max(created_rows, key=lambda r: r.value)
        players_map = {ps.player_id: ps.player for ps in waiting_sessions}
        skill_tiers = compute_club_skill_tiers(session.club_id)
        top_out = _serialize_upcoming_match(
            top_row,
            len(created_rows),
            players_map,
            include_ratings=True,
            skill_tiers=skill_tiers,
        )
        assert top_out is not None

    return GenerateQueueOut(
        queue_number=queue_number,
        generated_count=len(created_rows),
        top_match=top_out,
    )


def regenerate_queue_candidate(session: Session, upcoming_match_id: int) -> RegenerateQueueOut:
    with transaction.atomic():
        upcoming = UpcomingMatch.objects.filter(id=upcoming_match_id, session=session).first()
        if upcoming is None:
            raise HttpError(404, "Upcoming match not found in this session.")

        queue_number = upcoming.queue_number
        upcoming.delete()

        remaining = list(
            UpcomingMatch.objects.filter(session=session, queue_number=queue_number).order_by(
                "-value", "id"
            )
        )
        if not remaining:
            return RegenerateQueueOut(queue_number=queue_number, remaining_count=0, top_match=None)

        top_row = remaining[0]
        pids = [*top_row.team1_player_ids, *top_row.team2_player_ids]
        players_map = {p.id: p for p in Player.objects.filter(id__in=pids)}
        skill_tiers = compute_club_skill_tiers(session.club_id)
        top_out = _serialize_upcoming_match(
            top_row,
            len(remaining),
            players_map,
            include_ratings=True,
            skill_tiers=skill_tiers,
        )

    return RegenerateQueueOut(
        queue_number=queue_number,
        remaining_count=len(remaining),
        top_match=top_out,
    )


def start_upcoming_match_on_court(
    session: Session,
    court_id: int,
    upcoming_match_id: int | None = None,
) -> Match:
    with transaction.atomic():
        court = Court.objects.select_for_update().filter(id=court_id, session=session).first()
        if court is None:
            raise HttpError(404, "Court not found in this session.")
        if not court.active:
            raise HttpError(400, "Cannot start a match on a disabled court.")
        if Match.objects.filter(court=court, finished=False).exists():
            raise HttpError(409, "Court already has an active match in progress.")

        if upcoming_match_id is not None:
            upcoming = (
                UpcomingMatch.objects.select_for_update()
                .filter(id=upcoming_match_id, session=session)
                .first()
            )
        else:
            upcoming = (
                UpcomingMatch.objects.select_for_update()
                .filter(session=session, queue_number=0)
                .order_by("-value", "id")
                .first()
            )

        if upcoming is None:
            raise HttpError(404, "No upcoming match available to start.")

        t1_ids = list(upcoming.team1_player_ids)
        t2_ids = list(upcoming.team2_player_ids)
        all_ids = [*t1_ids, *t2_ids]
        if len(t1_ids) != 2 or len(t2_ids) != 2 or len(set(all_ids)) != 4:
            raise HttpError(400, "Upcoming match does not contain 4 distinct players.")

        in_match_ids = _active_match_player_ids(session)
        available_ids = set(
            PlayerSession.objects.filter(
                session=session,
                pause=False,
                player_id__in=all_ids,
            )
            .exclude(player_id__in=in_match_ids)
            .values_list("player_id", flat=True)
        )

        if len(available_ids) != 4:
            upcoming.delete()
            raise HttpError(
                409,
                "One or more players in this upcoming match are no longer available. "
                "Removed stale candidate.",
            )

        match = Match.objects.create(court=court)
        team1 = MatchTeam.objects.create(match=match, team_number=1)
        team2 = MatchTeam.objects.create(match=match, team_number=2)

        MatchParticipant.objects.bulk_create(
            [
                *(MatchParticipant(match_team=team1, player_id=pid) for pid in t1_ids),
                *(MatchParticipant(match_team=team2, player_id=pid) for pid in t2_ids),
            ]
        )

        started_queue = upcoming.queue_number
        UpcomingMatch.objects.filter(session=session, queue_number=started_queue).delete()
        UpcomingMatch.objects.filter(session=session, queue_number__gt=started_queue).update(
            queue_number=F("queue_number") - 1
        )

    return match


def finish_match_service(
    session: Session,
    match_id: int,
    team1_score: int,
    team2_score: int,
) -> FinishMatchOut:
    if not (0 <= team1_score <= 30) or not (0 <= team2_score <= 30):
        raise HttpError(400, "Scores must be between 0 and 30.")

    with transaction.atomic():
        match = (
            Match.objects.select_for_update()
            .select_related("court")
            .filter(id=match_id, court__session=session)
            .first()
        )
        if match is None:
            raise HttpError(404, "Match not found in this session.")
        if match.finished:
            raise HttpError(409, "Match is already finished.")

        team1 = match.teams.get(team_number=1)
        team2 = match.teams.get(team_number=2)

        cancelled = is_cancelled_game(team1_score, team2_score)

        team1.score = team1_score
        team2.score = team2_score

        if cancelled or team1_score == team2_score:
            team1.is_winner = False
            team2.is_winner = False
            winner_team = None
        elif team1_score > team2_score:
            team1.is_winner = True
            team2.is_winner = False
            winner_team = 1
        else:
            team1.is_winner = False
            team2.is_winner = True
            winner_team = 2

        team1.save(update_fields=["score", "is_winner"])
        team2.save(update_fields=["score", "is_winner"])

        match.cancelled = cancelled
        match.finished = True
        match.save()

        if not cancelled:
            p1_rows = list(
                Player.objects.select_for_update()
                .filter(match_participations__match_team=team1)
                .order_by("id")
            )
            p2_rows = list(
                Player.objects.select_for_update()
                .filter(match_participations__match_team=team2)
                .order_by("id")
            )

            ratings_a = [PlayerRating(p.id, float(p.mu), float(p.sigma)) for p in p1_rows]
            ratings_b = [PlayerRating(p.id, float(p.mu), float(p.sigma)) for p in p2_rows]

            before_by_player = {p.id: (p.mu, p.sigma) for p in (*p1_rows, *p2_rows)}
            updated_a, updated_b = rate_match(ratings_a, ratings_b, team1_score, team2_score)

            after_by_player: dict[int, tuple[Decimal, Decimal]] = {}
            for updated in (*updated_a, *updated_b):
                new_mu = Decimal(f"{updated.mu:.2f}")
                new_sigma = Decimal(f"{updated.sigma:.2f}")
                after_by_player[updated.player_id] = (new_mu, new_sigma)
                Player.objects.filter(id=updated.player_id).update(
                    mu=new_mu,
                    sigma=new_sigma,
                )

            participants = list(MatchParticipant.objects.filter(match_team__in=(team1, team2)))
            for mp in participants:
                before = before_by_player.get(mp.player_id)
                after = after_by_player.get(mp.player_id)
                if before is not None and after is not None:
                    mp.mu_before, mp.sigma_before = before
                    mp.mu_after, mp.sigma_after = after
            if participants:
                MatchParticipant.objects.bulk_update(
                    participants,
                    ["mu_before", "sigma_before", "mu_after", "sigma_after"],
                )

            played_ids = {p.id for p in (*p1_rows, *p2_rows)}
            PlayerSession.objects.filter(
                session=session,
                pause=False,
                player_id__in=played_ids,
            ).update(games_played=F("games_played") + 1)
            PlayerSession.objects.filter(
                session=session,
                pause=False,
            ).exclude(player_id__in=played_ids).update(games_skipped=F("games_skipped") + 1)

    return FinishMatchOut(
        match_id=match.id,
        court_number=match.court.number,
        team1_score=team1_score,
        team2_score=team2_score,
        cancelled=cancelled,
        winner_team=winner_team,
    )


def switch_player_service(
    session: Session,
    player_out_id: int,
    player_in_id: int,
) -> SwitchPlayersOut:
    if player_out_id == player_in_id:
        raise HttpError(400, "Cannot switch a player with themselves.")

    with transaction.atomic():
        ps_in = PlayerSession.objects.filter(
            session=session,
            player_id=player_in_id,
            pause=False,
        ).first()
        if ps_in is None:
            raise HttpError(400, "Replacement player must be active and unpaused in this session.")

        in_match_ids = _active_match_player_ids(session)
        if player_in_id in in_match_ids:
            raise HttpError(400, "Replacement player is already in an active match.")

        top_upcoming = _top_upcoming_by_queue(session)
        for upcoming, _ in top_upcoming:
            if player_in_id in upcoming.team1_player_ids or player_in_id in upcoming.team2_player_ids:
                raise HttpError(400, "Replacement player is already in an upcoming match.")

        # Case 1: Swap inside an active match
        mp = (
            MatchParticipant.objects.select_for_update()
            .filter(
                player_id=player_out_id,
                match_team__match__court__session=session,
                match_team__match__finished=False,
            )
            .first()
        )
        if mp is not None:
            mp.player_id = player_in_id
            mp.save(update_fields=["player"])
            return SwitchPlayersOut(swapped_in="active_match", queue_number=None)

        # Case 2: Swap inside a top upcoming match
        for upcoming, _ in top_upcoming:
            t1 = list(upcoming.team1_player_ids)
            t2 = list(upcoming.team2_player_ids)
            swapped = False
            if player_out_id in t1:
                t1[t1.index(player_out_id)] = player_in_id
                swapped = True
            elif player_out_id in t2:
                t2[t2.index(player_out_id)] = player_in_id
                swapped = True

            if swapped:
                upcoming.team1_player_ids = t1
                upcoming.team2_player_ids = t2
                upcoming.save(update_fields=["team1_player_ids", "team2_player_ids"])
                # Prune stale alternatives in the same queue slot
                UpcomingMatch.objects.filter(
                    session=session,
                    queue_number=upcoming.queue_number,
                ).exclude(id=upcoming.id).delete()
                return SwitchPlayersOut(
                    swapped_in="upcoming_match",
                    queue_number=upcoming.queue_number,
                )

    raise HttpError(400, "Player to switch out is not in an active or upcoming match.")


def build_session_summary(session: Session) -> SessionSummaryOut:
    skill_tiers = compute_club_skill_tiers(session.club_id)
    stats: dict[int, dict] = {}

    matches = (
        Match.objects.filter(court__session=session, finished=True, cancelled=False)
        .prefetch_related("teams__participants__player")
    )

    for match in matches:
        teams = list(match.teams.all())
        winner_team = next((t for t in teams if t.is_winner), None)
        if winner_team is None:
            continue
        loser_team = next((t for t in teams if t.id != winner_team.id), None)

        for participant in winner_team.participants.all():
            p = participant.player
            entry = stats.setdefault(
                p.id, {"player": p, "wins": 0, "losses": 0}
            )
            entry["wins"] += 1

        if loser_team is not None:
            for participant in loser_team.participants.all():
                p = participant.player
                entry = stats.setdefault(
                    p.id, {"player": p, "wins": 0, "losses": 0}
                )
                entry["losses"] += 1

    sorted_rows = sorted(
        stats.values(),
        key=lambda row: (
            -(row["wins"] / (row["wins"] + row["losses"])),
            -(row["wins"] + row["losses"]),
            row["player"].name.lower(),
        ),
    )

    leaderboard = [
        PlayerSummaryRowOut(
            rank=idx,
            player_id=row["player"].id,
            name=row["player"].name,
            gender=row["player"].gender,  # type: ignore[arg-type]
            skill_tier=skill_tiers.get(row["player"].id),
            games=row["wins"] + row["losses"],
            wins=row["wins"],
            losses=row["losses"],
            win_rate=round(row["wins"] / (row["wins"] + row["losses"]) * 100.0, 1),
        )
        for idx, row in enumerate(sorted_rows, start=1)
    ]

    return SessionSummaryOut(
        session=serialize_session(session, skill_tiers=skill_tiers),
        leaderboard=leaderboard,
    )


PLAYER_RATING_HISTORY_LIMIT = 200
PLAYER_SESSION_RATING_HISTORY_LIMIT = 200


def build_player_profile(
    club: Club,
    player: Player | None,
    *,
    is_admin: bool,
    has_linked_player: bool,
    linked_player_id: int | None,
    page: int = 1,
    page_size: int = 10,
) -> PlayerProfileOut:
    """Build a player's rating history, summary stats, and paginated recent matches."""
    bounded_page = max(1, page)
    bounded_size = max(1, min(page_size, 50))

    if player is None:
        return PlayerProfileOut(
            club_slug=club.slug,
            is_admin=is_admin,
            has_linked_player=has_linked_player,
            linked_player_id=linked_player_id,
            player=None,
            rating_history=[],
            session_rating_history=[],
            matches=PlayerMatchHistoryPageOut(
                items=[],
                total=0,
                page=1,
                page_size=bounded_size,
                total_pages=1,
                has_next=False,
                has_previous=False,
            ),
        )

    skill_tiers = compute_club_skill_tiers(club.id)
    has_winner_subquery = Exists(
        MatchTeam.objects.filter(
            match_id=OuterRef("match_team__match_id"),
            is_winner=True,
        )
    )

    non_cancelled_qs = MatchParticipant.objects.filter(
        player=player,
        match_team__match__court__session__club=club,
        match_team__match__finished=True,
        match_team__match__cancelled=False,
    ).annotate(has_winner=has_winner_subquery)

    agg = non_cancelled_qs.aggregate(
        games_played=Count("id"),
        wins=Count("id", filter=Q(match_team__is_winner=True)),
        losses=Count("id", filter=Q(match_team__is_winner=False, has_winner=True)),
    )
    games_played = int(agg["games_played"] or 0)
    wins = int(agg["wins"] or 0)
    losses = int(agg["losses"] or 0)
    decided = wins + losses
    win_rate = round((wins / decided) * 100.0, 1) if decided > 0 else 0.0

    # Chronological rating history (most recent N tracked non-cancelled matches)
    tracked_desc = list(
        non_cancelled_qs.filter(mu_before__isnull=False, mu_after__isnull=False)
        .select_related("match_team__match__court__session")
        .order_by(F("match_team__match__finished_at").desc(nulls_last=True), "-match_team__match_id")[
            :PLAYER_RATING_HISTORY_LIMIT
        ]
    )
    tracked_desc.reverse()

    rating_history: list[RatingHistoryPointOut] = []
    for mp in tracked_desc:
        match = mp.match_team.match
        sess = match.court.session
        assert mp.mu_before is not None and mp.mu_after is not None
        mu_delta = (mp.mu_after - mp.mu_before).quantize(Decimal("0.01"))
        won: bool | None = (
            True
            if mp.match_team.is_winner
            else (False if getattr(mp, "has_winner", False) else None)
        )
        rating_history.append(
            RatingHistoryPointOut(
                match_id=match.id,
                session_id=sess.id,
                session_uuid=sess.uuid,
                session_date=sess.date,
                session_venue=sess.venue,
                played_at=match.finished_at or match.started_at,
                mu_before=mp.mu_before,
                mu_after=mp.mu_after,
                mu_delta=mu_delta,
                won=won,
            )
        )

    # Multi-year session-level rating progression (up to latest N distinct sessions)
    recent_session_ids = list(
        Session.objects.filter(
            club=club,
            courts__matches__finished=True,
            courts__matches__cancelled=False,
            courts__matches__teams__participants__player=player,
            courts__matches__teams__participants__mu_before__isnull=False,
            courts__matches__teams__participants__mu_after__isnull=False,
        )
        .distinct()
        .order_by("-date", "-id")
        .values_list("id", flat=True)[:PLAYER_SESSION_RATING_HISTORY_LIMIT]
    )

    session_rating_history: list[SessionRatingHistoryPointOut] = []
    if recent_session_ids:
        session_rows = (
            MatchParticipant.objects.filter(
                player=player,
                mu_before__isnull=False,
                mu_after__isnull=False,
                match_team__match__finished=True,
                match_team__match__cancelled=False,
                match_team__match__court__session_id__in=recent_session_ids,
            )
            .order_by(
                "match_team__match__court__session__date",
                "match_team__match__court__session_id",
                F("match_team__match__finished_at").asc(nulls_last=True),
                "match_team__match_id",
            )
            .values_list(
                "match_team__match__court__session_id",
                "match_team__match__court__session__uuid",
                "match_team__match__court__session__date",
                "match_team__match__court__session__venue",
                "mu_before",
                "mu_after",
            )
        )
        grouped_sessions: list[dict] = []
        for sess_id, sess_uuid, sess_date, sess_venue, mu_before, mu_after in session_rows:
            delta = (mu_after - mu_before).quantize(Decimal("0.01"))
            if grouped_sessions and grouped_sessions[-1]["session_id"] == sess_id:
                grouped_sessions[-1]["mu_end"] = mu_after
                grouped_sessions[-1]["games"] += 1
                grouped_sessions[-1]["mu_delta"] += delta
            else:
                grouped_sessions.append(
                    {
                        "session_id": sess_id,
                        "session_uuid": sess_uuid,
                        "session_date": sess_date,
                        "session_venue": sess_venue,
                        "games": 1,
                        "mu_start": mu_before,
                        "mu_end": mu_after,
                        "mu_delta": delta,
                    }
                )
        session_rating_history = [
            SessionRatingHistoryPointOut(
                session_id=row["session_id"],
                session_uuid=row["session_uuid"],
                session_date=row["session_date"],
                session_venue=row["session_venue"],
                games=row["games"],
                mu_start=row["mu_start"],
                mu_end=row["mu_end"],
                mu_delta=row["mu_delta"].quantize(Decimal("0.01")),
            )
            for row in grouped_sessions
        ]

    recent_mu_delta: Decimal | None = None
    if session_rating_history:
        recent_mu_delta = session_rating_history[-1].mu_delta
    elif rating_history:
        latest_session_id = rating_history[-1].session_id
        session_delta = Decimal("0.00")
        for pt in reversed(rating_history):
            if pt.session_id != latest_session_id:
                break
            session_delta += pt.mu_delta
        recent_mu_delta = session_delta.quantize(Decimal("0.01"))

    # Paginated match history (all finished matches, most recent first)
    all_finished_qs = MatchParticipant.objects.filter(
        player=player,
        match_team__match__court__session__club=club,
        match_team__match__finished=True,
    ).order_by(F("match_team__match__finished_at").desc(nulls_last=True), "-match_team__match_id")

    total = all_finished_qs.count()
    total_pages = max(1, math.ceil(total / bounded_size))
    effective_page = min(bounded_page, total_pages)
    offset = (effective_page - 1) * bounded_size

    page_participations = list(
        all_finished_qs.select_related("match_team__match__court__session").prefetch_related(
            "match_team__match__teams__participants__player"
        )[offset : offset + bounded_size]
    )

    match_items: list[PlayerMatchHistoryItemOut] = []
    for mp in page_participations:
        match = mp.match_team.match
        sess = match.court.session
        teams = list(match.teams.all())
        if len(teams) != 2:
            continue
        t1 = teams[0] if teams[0].team_number == 1 else teams[1]
        t2 = teams[1] if teams[1].team_number == 2 else teams[0]
        player_team_num: Literal[1, 2] = 1 if mp.match_team.team_number == 1 else 2
        player_team_obj = t1 if player_team_num == 1 else t2
        opp_team_obj = t2 if player_team_num == 1 else t1

        if match.cancelled:
            outcome: Literal["win", "loss", "draw", "cancelled"] = "cancelled"
        elif player_team_obj.is_winner:
            outcome = "win"
        elif opp_team_obj.is_winner:
            outcome = "loss"
        else:
            outcome = "draw"

        mu_delta: Decimal | None = (
            (mp.mu_after - mp.mu_before).quantize(Decimal("0.01"))
            if mp.mu_before is not None and mp.mu_after is not None
            else None
        )

        match_items.append(
            PlayerMatchHistoryItemOut(
                match_id=match.id,
                session_id=sess.id,
                session_uuid=sess.uuid,
                session_date=sess.date,
                session_venue=sess.venue,
                court_number=match.court.number,
                started_at=match.started_at,
                finished_at=match.finished_at,
                cancelled=match.cancelled,
                player_team=player_team_num,
                outcome=outcome,
                team1=[
                    _brief_player(p.player, include_ratings=False, skill_tiers=skill_tiers)
                    for p in t1.participants.all()
                ],
                team2=[
                    _brief_player(p.player, include_ratings=False, skill_tiers=skill_tiers)
                    for p in t2.participants.all()
                ],
                team1_score=t1.score,
                team2_score=t2.score,
                mu_before=mp.mu_before,
                mu_after=mp.mu_after,
                mu_delta=mu_delta,
            )
        )

    return PlayerProfileOut(
        club_slug=club.slug,
        is_admin=is_admin,
        has_linked_player=has_linked_player,
        linked_player_id=linked_player_id,
        player=PlayerProfileSummaryOut(
            id=player.id,
            name=player.name,
            gender=player.gender,  # type: ignore[arg-type]
            mu=player.mu,
            sigma=player.sigma,
            skill_tier=skill_tiers.get(player.id, "green"),
            games_played=games_played,
            wins=wins,
            losses=losses,
            win_rate=win_rate,
            recent_mu_delta=recent_mu_delta,
        ),
        rating_history=rating_history,
        session_rating_history=session_rating_history,
        matches=PlayerMatchHistoryPageOut(
            items=match_items,
            total=total,
            page=effective_page,
            page_size=bounded_size,
            total_pages=total_pages,
            has_next=effective_page < total_pages,
            has_previous=effective_page > 1,
        ),
    )


def build_payment_report(
    club: Club,
    year: int | None = None,
    month: int | None = None,
    *,
    unpaid_only: bool = False,
    q: str | None = None,
    page: int = 1,
    page_size: int = 50,
) -> PaymentReportOut:
    today = get_club_today(club)
    y = year or today.year
    m = month or today.month
    bounded_page = max(1, page)
    bounded_size = max(1, min(page_size, 100))

    try:
        start_date = date(y, m, 1)
    except ValueError as exc:
        raise HttpError(400, "Invalid year or month.") from exc

    end_date = date(y + 1, 1, 1) if m == 12 else date(y, m + 1, 1)

    sessions = list(
        Session.objects.filter(club=club, date__gte=start_date, date__lt=end_date).order_by(
            "date", "id"
        )
    )
    if not sessions:
        return PaymentReportOut(
            club_slug=club.slug,
            year=y,
            month=m,
            sessions=[],
            players=[],
            total_players=0,
            total_unpaid=0,
            page=1,
            page_size=bounded_size,
            total_pages=1,
            has_next=False,
            has_previous=False,
        )

    skill_tiers = compute_club_skill_tiers(club.id)
    ps_qs = (
        PlayerSession.objects.filter(session__in=sessions)
        .select_related("player", "session")
        .order_by("player__name", "session__date")
    )
    search_term = q.strip() if q else ""
    if search_term:
        ps_qs = ps_qs.filter(player__name__icontains=search_term)

    by_player: dict[int, dict] = {}
    for ps in ps_qs:
        entry = by_player.setdefault(
            ps.player_id,
            {
                "player_id": ps.player_id,
                "name": ps.player.name,
                "by_session": {},
            },
        )
        entry["by_session"][ps.session_id] = ps

    player_rows: list[PaymentPlayerRowOut] = []
    for entry in by_player.values():
        attended = 0
        unpaid = 0
        cells: list[PaymentCellOut] = []

        for s in sessions:
            ps = entry["by_session"].get(s.id)
            has_payable_price = s.price is not None and s.price > Decimal("0.00")
            if ps is not None and (
                ps.games_played > 0 or ps.paid or has_payable_price or s.payments_enabled
            ):
                attended += 1
                if not ps.paid:
                    unpaid += 1
                cells.append(
                    PaymentCellOut(
                        session_id=s.id,
                        player_session_id=ps.id,
                        paid=ps.paid,
                        games_played=ps.games_played,
                        payment_method=ps.payment_method,  # type: ignore[arg-type]
                        payment_reference=ps.payment_reference,
                        paid_at=ps.paid_at,
                    )
                )
            else:
                cells.append(
                    PaymentCellOut(
                        session_id=s.id,
                        player_session_id=None,
                        paid=False,
                        games_played=0,
                    )
                )

        if attended == 0:
            continue
        if unpaid_only and unpaid == 0:
            continue

        player_rows.append(
            PaymentPlayerRowOut(
                player_id=entry["player_id"],
                name=entry["name"],
                skill_tier=skill_tiers.get(entry["player_id"]),
                sessions_attended=attended,
                unpaid_sessions=unpaid,
                cells=cells,
            )
        )

    player_rows.sort(key=lambda r: (-r.sessions_attended, r.name.lower()))

    total_players = len(player_rows)
    total_unpaid = sum(r.unpaid_sessions for r in player_rows)
    total_pages = max(1, math.ceil(total_players / bounded_size))
    effective_page = min(bounded_page, total_pages)
    offset = (effective_page - 1) * bounded_size
    page_players = player_rows[offset : offset + bounded_size]

    return PaymentReportOut(
        club_slug=club.slug,
        year=y,
        month=m,
        sessions=[
            PaymentSessionHeaderOut(
                id=s.id,
                uuid=s.uuid,
                date=s.date,
                venue=s.venue,
                price=s.price,
            )
            for s in sessions
        ],
        players=page_players,
        total_players=total_players,
        total_unpaid=total_unpaid,
        page=effective_page,
        page_size=bounded_size,
        total_pages=total_pages,
        has_next=effective_page < total_pages,
        has_previous=effective_page > 1,
    )


def _subtract_months(ref: date, months: int) -> date:
    total_months = ref.year * 12 + (ref.month - 1) - months
    year, month_zero = divmod(total_months, 12)
    month = month_zero + 1
    day = min(ref.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def reset_club_players_sigma(
    club: Club,
    sigma: Decimal = Decimal("4.00"),
) -> ResetSigmaOut:
    if not sigma.is_finite():
        raise HttpError(400, "Invalid sigma value.")
    target_sigma = sigma.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if target_sigma <= 0 or target_sigma >= Decimal(10000):
        raise HttpError(400, "sigma must be greater than 0 and less than 10000.")

    with transaction.atomic():
        qs = Player.objects.filter(club=club, archived=False)
        total_players = qs.count()
        updated_count = qs.exclude(sigma=target_sigma).update(sigma=target_sigma)

    return ResetSigmaOut(
        updated_count=updated_count,
        total_players=total_players,
        sigma=target_sigma,
    )


def archive_or_delete_players(club: Club, player_ids: Sequence[int]) -> tuple[int, int]:
    """
    Soft-archive players who have match or session history (preserving past match records
    and payment logs) and hard-delete players with no history at all.

    Returns ``(archived_count, deleted_count)``.
    """
    ids = list(dict.fromkeys(player_ids))
    if not ids:
        return 0, 0

    with_matches = set(
        MatchParticipant.objects.filter(player_id__in=ids).values_list("player_id", flat=True)
    )
    with_sessions = set(
        PlayerSession.objects.filter(player_id__in=ids).values_list("player_id", flat=True)
    )
    with_history = with_matches | with_sessions
    without_history = [pid for pid in ids if pid not in with_history]

    archived_count = 0
    if with_history:
        archived_count = Player.objects.filter(
            club=club,
            id__in=with_history,
            archived=False,
        ).update(archived=True, account=None, verified=False)

    deleted_count = 0
    if without_history:
        _, deleted_map = Player.objects.filter(club=club, id__in=without_history).delete()
        deleted_count = deleted_map.get(Player._meta.label, 0)

    return archived_count, deleted_count


def _get_inactive_player_records(
    club: Club,
    months: int = 6,
) -> tuple[date, list[Player], dict[int, ClubMembership]]:
    if months < 1 or months > 120:
        raise HttpError(400, "months must be between 1 and 120.")

    today = get_club_today(club)
    cutoff_date = _subtract_months(today, months)

    in_active_match_ids = set(
        MatchParticipant.objects.filter(
            match_team__match__court__session__club=club,
            match_team__match__finished=False,
        ).values_list("player_id", flat=True)
    )

    players_qs = (
        Player.objects.filter(club=club, archived=False)
        .select_related("account")
        .annotate(last_attended=Max("player_sessions__session__date"))
        .order_by("name")
    )

    inactive_players: list[Player] = []
    for player in players_qs:
        if player.id in in_active_match_ids:
            continue
        last_attended: date | None = getattr(player, "last_attended", None)
        if last_attended is not None:
            if last_attended < cutoff_date:
                inactive_players.append(player)
        else:
            created_date = (
                timezone.localtime(player.created_at).date()
                if timezone.is_aware(player.created_at)
                else player.created_at.date()
            )
            if created_date < cutoff_date:
                inactive_players.append(player)

    account_ids = {p.account_id for p in inactive_players if p.account_id is not None}
    memberships_by_account: dict[int, ClubMembership] = {}
    if account_ids:
        memberships_by_account = {
            m.account_id: m
            for m in ClubMembership.objects.filter(club=club, account_id__in=account_ids)
        }

    return cutoff_date, inactive_players, memberships_by_account


def preview_inactive_players(club: Club, months: int = 6) -> InactivePlayersPreviewOut:
    cutoff_date, inactive_players, memberships_by_account = _get_inactive_player_records(
        club, months=months
    )

    out_rows: list[InactivePlayerOut] = []
    for player in inactive_players:
        membership = memberships_by_account.get(player.account_id) if player.account_id else None
        will_remove_membership = bool(
            membership is not None and membership.role == ClubMembership.Role.MEMBER
        )
        out_rows.append(
            InactivePlayerOut(
                id=player.id,
                name=player.name,
                gender=player.gender,  # type: ignore[arg-type]
                mu=player.mu,
                sigma=player.sigma,
                last_attended=getattr(player, "last_attended", None),
                created_at=player.created_at,
                linked_account_email=player.account.email if player.account else None,
                membership_role=membership.role if membership else None,  # type: ignore[arg-type]
                will_remove_membership=will_remove_membership,
            )
        )

    return InactivePlayersPreviewOut(
        months=months,
        cutoff_date=cutoff_date,
        players=out_rows,
    )


def remove_inactive_players(
    club: Club,
    months: int = 6,
    player_ids: list[int] | None = None,
) -> RemoveInactivePlayersOut:
    if player_ids is not None and len(player_ids) == 0:
        raise HttpError(400, "Select at least one inactive player to remove.")

    with transaction.atomic():
        cutoff_date, eligible_players, _ = _get_inactive_player_records(club, months=months)

        if player_ids is not None:
            requested_ids = set(player_ids)
            targets = [p for p in eligible_players if p.id in requested_ids]
        else:
            targets = eligible_players

        target_ids = [p.id for p in targets]
        target_names = [p.name for p in targets]
        linked_account_ids = {p.account_id for p in targets if p.account_id is not None}

        if target_ids:
            archive_or_delete_players(club, target_ids)

        removed_memberships = 0
        if linked_account_ids:
            _, deleted_map = ClubMembership.objects.filter(
                club=club,
                account_id__in=linked_account_ids,
                role=ClubMembership.Role.MEMBER,
            ).delete()
            removed_memberships = deleted_map.get(ClubMembership._meta.label, 0)

    return RemoveInactivePlayersOut(
        months=months,
        cutoff_date=cutoff_date,
        removed_players=len(target_ids),
        removed_memberships=removed_memberships,
        removed_player_names=target_names,
    )

