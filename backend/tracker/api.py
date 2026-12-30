from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Literal
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Count, F, Max, Prefetch, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Status
from ninja.errors import HttpError
from ninja.security import django_auth

from accounts.models import Club
from accounts.permissions import (
    is_club_admin,
    is_club_member,
    require_club_admin,
    require_club_member,
    require_session_admin,
    require_session_member,
)

from .models import (
    Court,
    GenderPair,
    Match,
    Pair,
    Player,
    PlayerSession,
    Session,
    UpcomingMatch,
)
from .schemas import (
    AddSessionPlayersIn,
    ClubSettingsOut,
    ClubSettingsUpdateIn,
    CourtOut,
    FinishMatchIn,
    FinishMatchOut,
    GenerateQueueOut,
    InactivePlayersPreviewOut,
    PairCreateIn,
    PairOut,
    PausePlayerIn,
    PaymentReportOut,
    PlayerBulkImportIn,
    PlayerBulkImportOut,
    PlayerCreateIn,
    PlayerImportErrorOut,
    PlayerOut,
    PlayerUpdateIn,
    RegenerateQueueOut,
    RemoveInactivePlayersIn,
    RemoveInactivePlayersOut,
    ResetSigmaIn,
    ResetSigmaOut,
    SessionCreateIn,
    SessionOut,
    SessionPlayerOut,
    SessionStateOut,
    SessionSummaryOut,
    SessionUpdateIn,
    StartMatchIn,
    SwitchPlayersIn,
    SwitchPlayersOut,
    TogglePaymentOut,
)
from .services import (
    build_payment_report,
    build_session_state,
    build_session_summary,
    cancel_session_signup_service,
    finish_match_service,
    generate_queue_candidates,
    get_club_today,
    preview_inactive_players,
    regenerate_queue_candidate,
    remove_inactive_players,
    remove_player_from_session_service,
    reset_club_players_sigma,
    serialize_session,
    signup_for_session_service,
    start_upcoming_match_on_court,
    switch_player_service,
)

router = Router()

MAX_CLUB_VENUES = 50
MAX_VENUE_LENGTH = 100


def _normalize_venues(raw_venues: list[str]) -> list[str]:
    normalized: list[str] = []
    seen: set[str] = set()
    for raw in raw_venues:
        cleaned = raw.strip()
        if not cleaned:
            continue
        if len(cleaned) > MAX_VENUE_LENGTH:
            raise HttpError(
                400,
                f"Location name must be {MAX_VENUE_LENGTH} characters or fewer.",
            )
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        normalized.append(cleaned)
    if len(normalized) > MAX_CLUB_VENUES:
        raise HttpError(400, f"A club can have at most {MAX_CLUB_VENUES} saved locations.")
    return normalized


def _maybe_save_club_venue(club: Club, venue: str) -> None:
    current = list(club.venues) if isinstance(club.venues, list) else []
    cleaned = venue.strip()
    if not cleaned or len(cleaned) > MAX_VENUE_LENGTH:
        return
    if any(isinstance(v, str) and v.strip().lower() == cleaned.lower() for v in current):
        return
    if len(current) >= MAX_CLUB_VENUES:
        return
    club.venues = [*current, cleaned]
    club.save(update_fields=["venues"])


def _serialize_club_settings(club: Club) -> ClubSettingsOut:
    raw_venues = club.venues if isinstance(club.venues, list) else []
    venues = [v for v in raw_venues if isinstance(v, str) and v.strip()]
    return ClubSettingsOut(
        id=club.id,
        name=club.name,
        slug=club.slug,
        max_courts=club.max_courts,
        timezone=club.timezone,
        venues=venues,
        games_played_weight=club.games_played_weight,
        fairness_weight=club.fairness_weight,
        played_with_weight=club.played_with_weight,
        played_against_weight=club.played_against_weight,
        gender_weight=club.gender_weight,
        skill_difference_weight=club.skill_difference_weight,
    )


def _serialize_player(player: Player) -> PlayerOut:
    return PlayerOut(
        id=player.id,
        name=player.name,
        gender=player.gender,  # type: ignore[arg-type]
        mu=player.mu,
        sigma=player.sigma,
        account_id=player.account_id,
        verified=player.verified,
    )


# ====================== CLUB SETTINGS & ROSTER ======================


@router.get("/clubs/{slug}/settings", auth=django_auth, response=ClubSettingsOut)
def get_club_settings(request, slug: str):
    club, _ = require_club_admin(request.user, slug)
    return _serialize_club_settings(club)


@router.patch("/clubs/{slug}/settings", auth=django_auth, response=ClubSettingsOut)
def update_club_settings(request, slug: str, payload: ClubSettingsUpdateIn):
    club, _ = require_club_admin(request.user, slug)

    updates: list[str] = []
    if payload.name is not None:
        name = payload.name.strip()
        if not name:
            raise HttpError(400, "Club name cannot be empty.")
        club.name = name
        updates.append("name")

    if payload.max_courts is not None:
        if not (1 <= payload.max_courts <= 50):
            raise HttpError(400, "max_courts must be between 1 and 50.")
        club.max_courts = payload.max_courts
        updates.append("max_courts")

    if payload.timezone is not None:
        tz = payload.timezone.strip()
        if not tz:
            raise HttpError(400, "timezone cannot be empty.")
        club.timezone = tz
        updates.append("timezone")

    if payload.venues is not None:
        club.venues = _normalize_venues(payload.venues)
        updates.append("venues")

    weight_fields = (
        "games_played_weight",
        "fairness_weight",
        "played_with_weight",
        "played_against_weight",
        "gender_weight",
        "skill_difference_weight",
    )
    for field_name in weight_fields:
        val = getattr(payload, field_name)
        if val is not None:
            if val < 0:
                raise HttpError(400, f"{field_name} must be non-negative.")
            setattr(club, field_name, val)
            updates.append(field_name)

    if updates:
        club.save(update_fields=updates)

    return _serialize_club_settings(club)


@router.get("/clubs/{slug}/players", auth=django_auth, response=list[PlayerOut])
def list_club_players(
    request,
    slug: str,
    q: str | None = None,
    unlinked: bool = False,
):
    club, _ = require_club_admin(request.user, slug)
    qs = Player.objects.filter(club=club).order_by("name")
    if q:
        qs = qs.filter(name__icontains=q.strip())
    if unlinked:
        qs = qs.filter(account__isnull=True)
    return [_serialize_player(p) for p in qs]


@router.post("/clubs/{slug}/players", auth=django_auth, response={201: PlayerOut})
def create_club_player(request, slug: str, payload: PlayerCreateIn):
    club, _ = require_club_admin(request.user, slug)
    name = payload.name.strip()
    if not name:
        raise HttpError(400, "Player name is required.")

    try:
        with transaction.atomic():
            player = Player.objects.create(
                club=club,
                name=name,
                gender=payload.gender,
                mu=payload.mu,
                sigma=payload.sigma,
            )
    except IntegrityError as exc:
        raise HttpError(409, f"A player named '{name}' already exists in this club.") from exc

    return Status(201, _serialize_player(player))


def _normalize_import_gender(raw: str) -> Literal["M", "F"]:
    value = raw.strip().upper()
    if value in ("M", "MALE"):
        return "M"
    if value in ("F", "FEMALE"):
        return "F"
    raise ValueError(f"Invalid gender '{raw}'. Expected 'M' or 'F'.")


def _parse_import_decimal(
    raw: Decimal | float | str | None,
    *,
    field_name: str,
    default: Decimal,
    must_be_positive: bool = False,
) -> Decimal:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return default
    try:
        value = Decimal(str(raw).strip())
    except InvalidOperation as exc:
        raise ValueError(f"Invalid {field_name} value '{raw}'.") from exc
    if not value.is_finite():
        raise ValueError(f"Invalid {field_name} value '{raw}'.")
    quantized = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if abs(quantized) >= Decimal(10000):
        raise ValueError(f"{field_name} value '{raw}' is out of range.")
    if must_be_positive and quantized <= 0:
        raise ValueError(f"{field_name} must be greater than 0.")
    return quantized


@router.post("/clubs/{slug}/players/import", auth=django_auth, response=PlayerBulkImportOut)
def import_club_players(request, slug: str, payload: PlayerBulkImportIn):
    club, _ = require_club_admin(request.user, slug)
    if not payload.players:
        raise HttpError(400, "Provide at least one player to import.")
    if len(payload.players) > 2000:
        raise HttpError(400, "Cannot import more than 2000 players at once.")

    created = 0
    updated = 0
    skipped = 0
    errors: list[PlayerImportErrorOut] = []
    affected: list[Player] = []
    affected_ids: set[int] = set()

    with transaction.atomic():
        existing_by_name = {
            p.name: p for p in Player.objects.select_for_update().filter(club=club)
        }

        for idx, item in enumerate(payload.players):
            name = item.name.strip()
            if not name:
                errors.append(
                    PlayerImportErrorOut(
                        index=idx,
                        name=item.name,
                        reason="Player name cannot be empty.",
                    )
                )
                continue
            if len(name) > 100:
                errors.append(
                    PlayerImportErrorOut(
                        index=idx,
                        name=name[:100],
                        reason="Player name must be 100 characters or fewer.",
                    )
                )
                continue

            try:
                gender = _normalize_import_gender(item.gender)
                mu = _parse_import_decimal(
                    item.mu,
                    field_name="mu",
                    default=Decimal("25.00"),
                )
                sigma = _parse_import_decimal(
                    item.sigma,
                    field_name="sigma",
                    default=Decimal("4.00"),
                    must_be_positive=True,
                )
            except ValueError as exc:
                errors.append(PlayerImportErrorOut(index=idx, name=name, reason=str(exc)))
                continue

            existing = existing_by_name.get(name)
            if existing is not None:
                if payload.on_duplicate == "skip":
                    skipped += 1
                    continue
                existing.gender = gender
                existing.mu = mu
                existing.sigma = sigma
                existing.save(update_fields=["gender", "mu", "sigma"])
                updated += 1
                if existing.id not in affected_ids:
                    affected.append(existing)
                    affected_ids.add(existing.id)
            else:
                player = Player.objects.create(
                    club=club,
                    name=name,
                    gender=gender,
                    mu=mu,
                    sigma=sigma,
                )
                existing_by_name[name] = player
                created += 1
                affected.append(player)
                affected_ids.add(player.id)

    return PlayerBulkImportOut(
        created=created,
        updated=updated,
        skipped=skipped,
        errors=errors,
        players=[_serialize_player(p) for p in affected],
    )


@router.post("/clubs/{slug}/players/reset-sigma", auth=django_auth, response=ResetSigmaOut)
def reset_club_sigma(
    request,
    slug: str,
    payload: ResetSigmaIn | None = None,
):
    club, _ = require_club_admin(request.user, slug)
    target_sigma = payload.sigma if payload is not None else Decimal("4.00")
    return reset_club_players_sigma(club, sigma=target_sigma)


@router.get(
    "/clubs/{slug}/players/inactive",
    auth=django_auth,
    response=InactivePlayersPreviewOut,
)
def list_inactive_club_players(request, slug: str, months: int = 6):
    club, _ = require_club_admin(request.user, slug)
    return preview_inactive_players(club, months=months)


@router.post(
    "/clubs/{slug}/players/remove-inactive",
    auth=django_auth,
    response=RemoveInactivePlayersOut,
)
def remove_inactive_club_players(
    request,
    slug: str,
    payload: RemoveInactivePlayersIn | None = None,
):
    club, _ = require_club_admin(request.user, slug)
    months = payload.months if payload is not None else 6
    player_ids = payload.player_ids if payload is not None else None
    return remove_inactive_players(club, months=months, player_ids=player_ids)


@router.patch("/clubs/{slug}/players/{player_id}", auth=django_auth, response=PlayerOut)
def update_club_player(request, slug: str, player_id: int, payload: PlayerUpdateIn):
    club, _ = require_club_admin(request.user, slug)
    player = get_object_or_404(Player, id=player_id, club=club)

    updates: list[str] = []
    if payload.name is not None:
        name = payload.name.strip()
        if not name:
            raise HttpError(400, "Player name cannot be empty.")
        player.name = name
        updates.append("name")

    if payload.gender is not None:
        player.gender = payload.gender
        updates.append("gender")

    if payload.mu is not None:
        player.mu = payload.mu
        updates.append("mu")

    if payload.sigma is not None:
        player.sigma = payload.sigma
        updates.append("sigma")

    if updates:
        try:
            with transaction.atomic():
                player.save(update_fields=updates)
        except IntegrityError as exc:
            raise HttpError(409, "A player with that name already exists in this club.") from exc

    return _serialize_player(player)


@router.delete("/clubs/{slug}/players/{player_id}", auth=django_auth)
def delete_club_player(request, slug: str, player_id: int):
    club, _ = require_club_admin(request.user, slug)
    player = get_object_or_404(Player, id=player_id, club=club)
    player.delete()
    return {"status": "ok"}


# ====================== SESSIONS ======================


def _sessions_with_counts(club: Club):
    return (
        Session.objects.filter(club=club)
        .select_related("club")
        .annotate(
            player_count=Count("player_sessions", distinct=True),
            match_count=Count(
                "courts__matches",
                filter=Q(courts__matches__finished=True, courts__matches__cancelled=False),
                distinct=True,
            ),
        )
    )


def _clean_session_venue(raw: str | None) -> str:
    cleaned = (raw or "").strip() or "Main Hall"
    if len(cleaned) > MAX_VENUE_LENGTH:
        raise HttpError(400, f"Location name must be {MAX_VENUE_LENGTH} characters or fewer.")
    return cleaned


@router.get("/clubs/{slug}/sessions", auth=django_auth, response=list[SessionOut])
def list_club_sessions(
    request,
    slug: str,
    scope: Literal["all", "upcoming", "past"] = "all",
):
    club, _ = require_club_member(request.user, slug)
    club_today = get_club_today(club)

    player_sessions_prefetch = Prefetch(
        "player_sessions",
        queryset=PlayerSession.objects.select_related("player").order_by("player__name"),
    )
    qs = _sessions_with_counts(club).prefetch_related(player_sessions_prefetch)

    if scope == "upcoming":
        qs = qs.filter(
            Q(active=True) | Q(ended_at__isnull=True, date__gte=club_today)
        ).order_by("-active", "date", F("start_time").asc(nulls_last=True), "id")
    elif scope == "past":
        qs = qs.filter(
            Q(active=False) & (Q(ended_at__isnull=False) | Q(date__lt=club_today))
        ).order_by("-date", "-id")
    else:
        qs = qs.order_by("-active", "-date", "-id")

    viewer_player_id = (
        Player.objects.filter(club=club, account=request.user)
        .values_list("id", flat=True)
        .first()
    )

    return [
        serialize_session(s, viewer_player_id=viewer_player_id, club_today=club_today)
        for s in qs
    ]


@router.post("/clubs/{slug}/sessions", auth=django_auth, response={201: SessionOut})
def create_club_session(request, slug: str, payload: SessionCreateIn):
    club, _ = require_club_admin(request.user, slug)
    if payload.initial_courts < 0 or payload.initial_courts > club.max_courts:
        raise HttpError(400, f"initial_courts must be between 0 and {club.max_courts}.")
    if payload.max_players is not None and not (1 <= payload.max_players <= 500):
        raise HttpError(400, "max_players must be between 1 and 500.")

    venue = _clean_session_venue(payload.venue)

    with transaction.atomic():
        session = Session.objects.create(
            club=club,
            date=payload.session_date or timezone.localdate(),
            start_time=payload.start_time,
            venue=venue,
            active=payload.active,
            signup_open=payload.signup_open,
            max_players=payload.max_players,
        )
        if payload.initial_courts > 0:
            Court.objects.bulk_create(
                [
                    Court(session=session, number=n, active=True)
                    for n in range(1, payload.initial_courts + 1)
                ]
            )
        if payload.save_venue:
            _maybe_save_club_venue(club, venue)

    viewer_player_id = (
        Player.objects.filter(club=club, account=request.user)
        .values_list("id", flat=True)
        .first()
    )
    return Status(201, serialize_session(session, viewer_player_id=viewer_player_id))


@router.patch("/clubs/{slug}/sessions/{session_uuid}", auth=django_auth, response=SessionOut)
def update_club_session(request, slug: str, session_uuid: UUID, payload: SessionUpdateIn):
    club, _ = require_club_admin(request.user, slug)
    session = get_object_or_404(_sessions_with_counts(club), uuid=session_uuid)

    new_venue: str | None = None
    if payload.venue is not None:
        new_venue = _clean_session_venue(payload.venue)
        session.venue = new_venue
    if payload.session_date is not None:
        session.date = payload.session_date
    if payload.clear_start_time:
        session.start_time = None
    elif payload.start_time is not None:
        session.start_time = payload.start_time
    if payload.active is not None:
        session.active = payload.active
    if payload.signup_open is not None:
        session.signup_open = payload.signup_open
    if payload.clear_max_players:
        session.max_players = None
    elif payload.max_players is not None:
        if not (1 <= payload.max_players <= 500):
            raise HttpError(400, "max_players must be between 1 and 500.")
        session.max_players = payload.max_players

    with transaction.atomic():
        session.save()
        if payload.save_venue and new_venue is not None:
            _maybe_save_club_venue(club, new_venue)

    viewer_player_id = (
        Player.objects.filter(club=club, account=request.user)
        .values_list("id", flat=True)
        .first()
    )
    return serialize_session(session, viewer_player_id=viewer_player_id)


@router.post("/sessions/{session_uuid}/signup", auth=django_auth, response={201: SessionOut})
def signup_for_session(request, session_uuid: UUID):
    session, _ = require_session_member(request.user, session_uuid)
    return Status(201, signup_for_session_service(session, request.user))


@router.delete("/sessions/{session_uuid}/signup", auth=django_auth, response=SessionOut)
def cancel_session_signup(request, session_uuid: UUID):
    session, _ = require_session_member(request.user, session_uuid)
    return cancel_session_signup_service(session, request.user)


@router.delete("/clubs/{slug}/sessions/{session_uuid}", auth=django_auth)
def delete_club_session(request, slug: str, session_uuid: UUID):
    club, _ = require_club_admin(request.user, slug)
    session = get_object_or_404(Session, uuid=session_uuid, club=club)
    session.delete()
    return {"status": "ok"}


@router.get("/sessions/{session_uuid}/state", response=SessionStateOut)
def get_session_state(request, session_uuid: UUID):
    session = get_object_or_404(Session.objects.select_related("club"), uuid=session_uuid)
    admin = is_club_admin(request.user, session.club)
    member = admin or is_club_member(request.user, session.club)
    viewer_player_id: int | None = None
    if member and getattr(request.user, "is_authenticated", False):
        viewer_player_id = (
            Player.objects.filter(club=session.club, account=request.user)
            .values_list("id", flat=True)
            .first()
        )
    return build_session_state(
        session,
        is_admin=admin,
        is_club_member=member,
        viewer_player_id=viewer_player_id,
    )


@router.get("/sessions/{session_uuid}/summary", response=SessionSummaryOut)
def get_session_summary(request, session_uuid: UUID):
    session = get_object_or_404(Session.objects.select_related("club"), uuid=session_uuid)
    return build_session_summary(session)


# ====================== LIVE SESSION CONTROLS ======================


@router.post(
    "/sessions/{session_uuid}/players",
    auth=django_auth,
    response=list[SessionPlayerOut],
)
def add_players_to_session(request, session_uuid: UUID, payload: AddSessionPlayersIn):
    session, _ = require_session_admin(request.user, session_uuid)
    if not payload.player_ids:
        raise HttpError(400, "player_ids cannot be empty.")

    club_players = list(Player.objects.filter(club=session.club, id__in=payload.player_ids))
    if len(club_players) != len(set(payload.player_ids)):
        raise HttpError(404, "One or more players were not found in this club.")

    results: list[SessionPlayerOut] = []
    with transaction.atomic():
        for player in club_players:
            ps, created = PlayerSession.objects.get_or_create(session=session, player=player)
            if not created and ps.pause:
                ps.pause = False
                ps.save(update_fields=["pause"])
            results.append(
                SessionPlayerOut(
                    player_session_id=ps.id,
                    player_id=player.id,
                    name=player.name,
                    gender=player.gender,  # type: ignore[arg-type]
                    mu=player.mu,
                    games_played=ps.games_played,
                    games_skipped=ps.games_skipped,
                    pause=ps.pause,
                    paid=ps.paid,
                )
            )
    return results


@router.delete("/sessions/{session_uuid}/players/{player_id}", auth=django_auth)
def remove_player_from_session(request, session_uuid: UUID, player_id: int):
    session, _ = require_session_admin(request.user, session_uuid)
    remove_player_from_session_service(session, player_id)
    return {"status": "ok"}


@router.post(
    "/sessions/{session_uuid}/players/{player_id}/pause",
    auth=django_auth,
    response=SessionPlayerOut,
)
def set_player_pause(request, session_uuid: UUID, player_id: int, payload: PausePlayerIn):
    session, _ = require_session_admin(request.user, session_uuid)
    ps = get_object_or_404(
        PlayerSession.objects.select_related("player"),
        session=session,
        player_id=player_id,
    )
    ps.pause = payload.pause
    ps.save(update_fields=["pause"])

    return SessionPlayerOut(
        player_session_id=ps.id,
        player_id=ps.player_id,
        name=ps.player.name,
        gender=ps.player.gender,  # type: ignore[arg-type]
        mu=ps.player.mu,
        games_played=ps.games_played,
        games_skipped=ps.games_skipped,
        pause=ps.pause,
        paid=ps.paid,
    )


@router.post("/sessions/{session_uuid}/courts", auth=django_auth, response={201: CourtOut})
def add_court(request, session_uuid: UUID):
    session, _ = require_session_admin(request.user, session_uuid)

    with transaction.atomic():
        inactive_court = (
            Court.objects.select_for_update()
            .filter(session=session, active=False)
            .order_by("number")
            .first()
        )
        if inactive_court is not None:
            inactive_court.active = True
            inactive_court.save(update_fields=["active"])
            court = inactive_court
        else:
            last_number = (
                Court.objects.filter(session=session).aggregate(Max("number"))["number__max"] or 0
            )
            if last_number >= session.club.max_courts:
                raise HttpError(
                    400,
                    f"Maximum of {session.club.max_courts} courts allowed. "
                    "Increase max_courts in club settings.",
                )
            court = Court.objects.create(session=session, number=last_number + 1, active=True)

    return Status(201, CourtOut(id=court.id, number=court.number, active=court.active, match=None))


@router.post(
    "/sessions/{session_uuid}/courts/{court_id}/disable",
    auth=django_auth,
    response=CourtOut,
)
def disable_court(request, session_uuid: UUID, court_id: int):
    session, _ = require_session_admin(request.user, session_uuid)

    with transaction.atomic():
        court = get_object_or_404(
            Court.objects.select_for_update(),
            id=court_id,
            session=session,
        )
        if Match.objects.filter(court=court, finished=False).exists():
            raise HttpError(409, "Cannot disable court while an active match is in progress.")
        court.active = False
        court.save(update_fields=["active"])

    return CourtOut(id=court.id, number=court.number, active=court.active, match=None)


@router.post(
    "/sessions/{session_uuid}/queue/{queue_number}/generate",
    auth=django_auth,
    response=GenerateQueueOut,
)
def generate_upcoming_match(request, session_uuid: UUID, queue_number: int):
    session, _ = require_session_admin(request.user, session_uuid)
    return generate_queue_candidates(session, queue_number)


@router.post(
    "/sessions/{session_uuid}/queue/{upcoming_match_id}/regenerate",
    auth=django_auth,
    response=RegenerateQueueOut,
)
def regenerate_upcoming_match(request, session_uuid: UUID, upcoming_match_id: int):
    session, _ = require_session_admin(request.user, session_uuid)
    return regenerate_queue_candidate(session, upcoming_match_id)


@router.delete("/sessions/{session_uuid}/queue/{queue_number}", auth=django_auth)
def clear_queue_slot(request, session_uuid: UUID, queue_number: int):
    session, _ = require_session_admin(request.user, session_uuid)
    with transaction.atomic():
        UpcomingMatch.objects.filter(session=session, queue_number=queue_number).delete()
        UpcomingMatch.objects.filter(session=session, queue_number__gt=queue_number).update(
            queue_number=F("queue_number") - 1
        )
    return {"status": "ok"}


@router.post(
    "/sessions/{session_uuid}/courts/{court_id}/start-match",
    auth=django_auth,
    response={201: dict},
)
def start_match(
    request,
    session_uuid: UUID,
    court_id: int,
    payload: StartMatchIn | None = None,
):
    session, _ = require_session_admin(request.user, session_uuid)
    upcoming_id = payload.upcoming_match_id if payload is not None else None
    match = start_upcoming_match_on_court(session, court_id, upcoming_match_id=upcoming_id)
    return Status(201, {"match_id": match.id, "court_id": match.court_id})


@router.post(
    "/sessions/{session_uuid}/matches/{match_id}/finish",
    auth=django_auth,
    response=FinishMatchOut,
)
def finish_match(request, session_uuid: UUID, match_id: int, payload: FinishMatchIn):
    session, _ = require_session_admin(request.user, session_uuid)
    return finish_match_service(session, match_id, payload.team1_score, payload.team2_score)


@router.post(
    "/sessions/{session_uuid}/switch-players",
    auth=django_auth,
    response=SwitchPlayersOut,
)
def switch_players(request, session_uuid: UUID, payload: SwitchPlayersIn):
    session, _ = require_session_admin(request.user, session_uuid)
    return switch_player_service(session, payload.player_out_id, payload.player_in_id)


@router.post("/sessions/{session_uuid}/pairs", auth=django_auth, response={201: PairOut})
def create_pair(request, session_uuid: UUID, payload: PairCreateIn):
    session, _ = require_session_admin(request.user, session_uuid)

    has_p2 = payload.player2_session_id is not None
    has_gender = payload.required_gender is not None
    if has_p2 == has_gender:
        raise HttpError(400, "Provide exactly one of player2_session_id or required_gender.")

    with transaction.atomic():
        p1_s = (
            PlayerSession.objects.select_related("player")
            .filter(id=payload.player1_session_id, session=session)
            .first()
        )
        if p1_s is None:
            raise HttpError(404, "Player 1 not found in this session.")

        used_ids: set[int] = set()
        for a, b in Pair.objects.filter(session=session).values_list(
            "player1_session_id", "player2_session_id"
        ):
            used_ids.add(a)
            used_ids.add(b)
        used_ids.update(
            GenderPair.objects.filter(session=session).values_list("player_session_id", flat=True)
        )

        if p1_s.id in used_ids:
            raise HttpError(409, f"{p1_s.player.name} is already paired in this session.")

        if has_gender:
            assert payload.required_gender is not None
            gpair = GenderPair.objects.create(
                session=session,
                player_session=p1_s,
                gender=payload.required_gender,
            )
            return Status(
                201,
                PairOut(
                    id=gpair.id,
                    kind="gender",
                    player1_session_id=p1_s.id,
                    player1_name=p1_s.player.name,
                    player1_gender=p1_s.player.gender,  # type: ignore[arg-type]
                    required_gender=gpair.gender,  # type: ignore[arg-type]
                ),
            )

        assert payload.player2_session_id is not None
        if payload.player1_session_id == payload.player2_session_id:
            raise HttpError(400, "Cannot pair a player with themselves.")

        p2_s = (
            PlayerSession.objects.select_related("player")
            .filter(id=payload.player2_session_id, session=session)
            .first()
        )
        if p2_s is None:
            raise HttpError(404, "Player 2 not found in this session.")
        if p2_s.id in used_ids:
            raise HttpError(409, f"{p2_s.player.name} is already paired in this session.")

        pair = Pair.objects.create(session=session, player1_session=p1_s, player2_session=p2_s)
        return Status(
            201,
            PairOut(
                id=pair.id,
                kind="pair",
                player1_session_id=p1_s.id,
                player1_name=p1_s.player.name,
                player1_gender=p1_s.player.gender,  # type: ignore[arg-type]
                player2_session_id=p2_s.id,
                player2_name=p2_s.player.name,
                player2_gender=p2_s.player.gender,  # type: ignore[arg-type]
            ),
        )


@router.delete("/sessions/{session_uuid}/pairs/{pair_id}", auth=django_auth)
def delete_pair(
    request,
    session_uuid: UUID,
    pair_id: int,
    kind: Literal["pair", "gender"] = "pair",
):
    session, _ = require_session_admin(request.user, session_uuid)
    model = GenderPair if kind == "gender" else Pair
    deleted, _ = model.objects.filter(id=pair_id, session=session).delete()
    if deleted == 0:
        raise HttpError(404, "Pair not found in this session.")
    return {"status": "ok"}


# ====================== PAYMENTS ======================


@router.get("/clubs/{slug}/payments", auth=django_auth, response=PaymentReportOut)
def get_club_payments(
    request,
    slug: str,
    year: int | None = None,
    month: int | None = None,
    unpaid_only: bool = False,
):
    club, _ = require_club_admin(request.user, slug)
    return build_payment_report(club, year=year, month=month, unpaid_only=unpaid_only)


@router.post(
    "/clubs/{slug}/payments/{player_session_id}/toggle",
    auth=django_auth,
    response=TogglePaymentOut,
)
def toggle_payment(request, slug: str, player_session_id: int):
    club, _ = require_club_admin(request.user, slug)
    ps = get_object_or_404(
        PlayerSession,
        id=player_session_id,
        session__club=club,
    )
    ps.paid = not ps.paid
    ps.save(update_fields=["paid"])
    return TogglePaymentOut(player_session_id=ps.id, paid=ps.paid)
