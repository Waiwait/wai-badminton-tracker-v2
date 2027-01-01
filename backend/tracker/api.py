import hmac
import json
import math
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Literal
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Count, F, Max, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Status
from ninja.errors import HttpError
from ninja.security import django_auth

from accounts.auth_services import get_app_base_url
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
    MatchParticipant,
    MonzoWebhookEvent,
    Pair,
    Player,
    PlayerSession,
    Session,
    SessionPaymentCredit,
    SessionWaitlistEntry,
    UpcomingMatch,
)
from .monzo import (
    disconnect_club_monzo_webhook,
    ensure_club_webhook_secret,
    ensure_payment_reference,
    normalize_monzo_account_id,
    normalize_monzo_username,
    parse_session_price,
    process_monzo_webhook,
    register_club_monzo_webhook,
    rotate_club_webhook_secret,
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
    MonzoWebhookDisconnectIn,
    MonzoWebhookEventOut,
    MonzoWebhookReceiveOut,
    MonzoWebhookRegisterIn,
    MonzoWebhookRegisterOut,
    PairCreateIn,
    PairOut,
    PausePlayerIn,
    PaymentReportOut,
    PlayerBulkImportIn,
    PlayerBulkImportOut,
    PlayerCreateIn,
    PlayerImportErrorOut,
    PlayerListOut,
    PlayerOut,
    PlayerProfileOut,
    PlayerUpdateIn,
    RegenerateQueueOut,
    RemoveInactivePlayersIn,
    RemoveInactivePlayersOut,
    ResetSigmaIn,
    ResetSigmaOut,
    SessionCreateIn,
    SessionListOut,
    SessionMatchHistoryPageOut,
    SessionOut,
    SessionPlayerOut,
    SessionSignedUpPlayerOut,
    SessionStateOut,
    SessionSummaryOut,
    SessionTransferIn,
    SessionUpdateIn,
    SkillTier,
    StartMatchIn,
    SwitchPlayersIn,
    SwitchPlayersOut,
    TogglePaymentOut,
    TransferCandidateOut,
)
from .services import (
    apply_payment_credit_if_any,
    archive_or_delete_players,
    build_payment_report,
    build_player_profile,
    build_session_match_history_page,
    build_session_state,
    build_session_summary,
    cancel_session_signup_service,
    compute_club_skill_tiers,
    finish_match_service,
    generate_queue_candidates,
    get_club_today,
    get_session_status,
    preview_inactive_players,
    regenerate_queue_candidate,
    remove_inactive_players,
    remove_player_from_session_service,
    reset_club_players_sigma,
    serialize_session,
    list_transfer_candidates,
    promote_waitlist,
    signup_for_session_service,
    transfer_session_spot_service,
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


def _build_club_monzo_webhook_url(club: Club, request) -> str | None:
    if not club.monzo_webhook_secret:
        return None
    base_url = get_app_base_url(request)
    return f"{base_url}/api/tracker/clubs/{club.slug}/webhooks/monzo/{club.monzo_webhook_secret}"


def _serialize_club_settings(club: Club, request=None) -> ClubSettingsOut:
    raw_venues = club.venues if isinstance(club.venues, list) else []
    venues = [v for v in raw_venues if isinstance(v, str) and v.strip()]
    webhook_url = (
        _build_club_monzo_webhook_url(club, request) if request is not None else None
    )
    player_stats = Player.objects.filter(club=club, archived=False).aggregate(
        player_count=Count("id"),
        players_needing_sigma_reset=Count("id", filter=~Q(sigma=Decimal("4.00"))),
    )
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
        session_signups_enabled=club.session_signups_enabled,
        payments_enabled=club.payments_enabled,
        monzo_payments_enabled=club.monzo_payments_enabled,
        monzo_username=club.monzo_username,
        default_session_price=club.default_session_price,
        monzo_webhook_url=webhook_url,
        monzo_account_id=club.monzo_account_id,
        monzo_webhook_id=club.monzo_webhook_id,
        monzo_last_webhook_at=club.monzo_last_webhook_at,
        player_count=int(player_stats["player_count"] or 0),
        players_needing_sigma_reset=int(player_stats["players_needing_sigma_reset"] or 0),
    )


def _serialize_player(
    player: Player,
    *,
    skill_tier: SkillTier | None = None,
    include_admin_fields: bool = True,
) -> PlayerOut:
    return PlayerOut(
        id=player.id,
        name=player.name,
        gender=player.gender,  # type: ignore[arg-type]
        mu=player.mu if include_admin_fields else None,
        sigma=player.sigma if include_admin_fields else None,
        skill_tier=skill_tier,
        account_id=player.account_id if include_admin_fields else None,
        verified=player.verified if include_admin_fields else False,
    )


# ====================== CLUB SETTINGS & MEMBERS ======================


@router.get("/clubs/{slug}/settings", auth=django_auth, response=ClubSettingsOut)
def get_club_settings(request, slug: str):
    club, _ = require_club_admin(request.user, slug)
    return _serialize_club_settings(club, request=request)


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

    if payload.monzo_username is not None:
        club.monzo_username = normalize_monzo_username(payload.monzo_username)
        updates.append("monzo_username")

    if payload.clear_default_session_price:
        club.default_session_price = None
        updates.append("default_session_price")
    elif payload.default_session_price is not None:
        club.default_session_price = parse_session_price(
            payload.default_session_price,
            field_name="default_session_price",
        )
        updates.append("default_session_price")

    if payload.monzo_account_id is not None:
        club.monzo_account_id = normalize_monzo_account_id(payload.monzo_account_id)
        updates.append("monzo_account_id")

    # Cascading settings: session_signups_enabled -> payments_enabled -> monzo_payments_enabled
    if payload.session_signups_enabled is not None:
        club.session_signups_enabled = payload.session_signups_enabled
        updates.append("session_signups_enabled")
        if not club.session_signups_enabled:
            if club.payments_enabled:
                club.payments_enabled = False
                updates.append("payments_enabled")
            if club.monzo_payments_enabled:
                club.monzo_payments_enabled = False
                updates.append("monzo_payments_enabled")

    if payload.payments_enabled is not None:
        if payload.payments_enabled and not club.session_signups_enabled:
            raise HttpError(
                400,
                "Enable future sessions & sign-ups before enabling payments.",
            )
        club.payments_enabled = payload.payments_enabled
        updates.append("payments_enabled")
        if not club.payments_enabled and club.monzo_payments_enabled:
            club.monzo_payments_enabled = False
            updates.append("monzo_payments_enabled")

    if payload.monzo_payments_enabled is not None:
        if payload.monzo_payments_enabled and not club.payments_enabled:
            raise HttpError(
                400,
                "Enable session payments before enabling Monzo.me payments.",
            )
        club.monzo_payments_enabled = payload.monzo_payments_enabled
        updates.append("monzo_payments_enabled")

    if club.monzo_payments_enabled:
        if not club.monzo_username:
            raise HttpError(
                400,
                "Enter your club's Monzo.me username before enabling Monzo payments.",
            )
        if not club.monzo_webhook_secret:
            ensure_club_webhook_secret(club, save=False)
            updates.append("monzo_webhook_secret")

    if updates:
        club.save(update_fields=list(dict.fromkeys(updates)))

    return _serialize_club_settings(club, request=request)


@router.get("/clubs/{slug}/players", auth=django_auth, response=PlayerListOut)
def list_club_players(
    request,
    slug: str,
    q: str | None = None,
    gender: Literal["M", "F"] | None = None,
    unlinked: bool = False,
    page: int = 1,
    page_size: int = 50,
):
    club, membership = require_club_member(request.user, slug)
    is_admin = membership.is_club_admin
    bounded_page = max(1, page)
    bounded_size = max(1, min(page_size, 200))

    qs = Player.objects.filter(club=club, archived=False).order_by("name", "id")
    if q and q.strip():
        qs = qs.filter(name__icontains=q.strip())
    if gender in ("M", "F"):
        qs = qs.filter(gender=gender)
    if unlinked and is_admin:
        qs = qs.filter(account__isnull=True)

    total = qs.count()
    total_pages = max(1, math.ceil(total / bounded_size))
    effective_page = min(bounded_page, total_pages)
    offset = (effective_page - 1) * bounded_size
    page_players = list(qs[offset : offset + bounded_size])

    skill_tiers = compute_club_skill_tiers(club.id) if page_players else {}
    return PlayerListOut(
        items=[
            _serialize_player(
                p,
                skill_tier=skill_tiers.get(p.id),
                include_admin_fields=is_admin,
            )
            for p in page_players
        ],
        total=total,
        page=effective_page,
        page_size=bounded_size,
        total_pages=total_pages,
        has_next=effective_page < total_pages,
        has_previous=effective_page > 1,
    )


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

    skill_tiers = compute_club_skill_tiers(club.id)
    return Status(201, _serialize_player(player, skill_tier=skill_tiers.get(player.id)))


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
            p.name: p for p in Player.objects.select_for_update().filter(club=club, archived=False)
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

    skill_tiers = compute_club_skill_tiers(club.id)
    return PlayerBulkImportOut(
        created=created,
        updated=updated,
        skipped=skipped,
        errors=errors,
        players=[_serialize_player(p, skill_tier=skill_tiers.get(p.id)) for p in affected],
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
    player = get_object_or_404(Player, id=player_id, club=club, archived=False)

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

    skill_tiers = compute_club_skill_tiers(club.id)
    return _serialize_player(player, skill_tier=skill_tiers.get(player.id))


@router.delete("/clubs/{slug}/players/{player_id}", auth=django_auth)
def delete_club_player(request, slug: str, player_id: int):
    club, _ = require_club_admin(request.user, slug)
    player = get_object_or_404(Player, id=player_id, club=club, archived=False)
    if MatchParticipant.objects.filter(
        player=player,
        match_team__match__finished=False,
    ).exists():
        raise HttpError(409, "Cannot remove a player who is currently in an active match.")
    with transaction.atomic():
        archived_count, _ = archive_or_delete_players(club, [player.id])
    return {"status": "ok", "archived": archived_count > 0}


@router.get("/clubs/{slug}/player-profile", auth=django_auth, response=PlayerProfileOut)
def get_player_profile(
    request,
    slug: str,
    player_id: int | None = None,
    page: int = 1,
    page_size: int = 10,
):
    """
    Return rating history and paginated recent match history for the signed-in
    member's linked player profile (or any club player when requested by an admin).
    """
    club, _ = require_club_member(request.user, slug)
    admin = is_club_admin(request.user, club)
    linked_player = Player.objects.filter(club=club, account=request.user, archived=False).first()

    if player_id is not None:
        if not admin and (linked_player is None or player_id != linked_player.id):
            raise HttpError(403, "Only club admins can view other players' profiles.")
        target_player: Player | None = get_object_or_404(
            Player, id=player_id, club=club, archived=False
        )
    else:
        target_player = linked_player

    return build_player_profile(
        club,
        target_player,
        is_admin=admin,
        has_linked_player=linked_player is not None,
        linked_player_id=linked_player.id if linked_player is not None else None,
        page=page,
        page_size=page_size,
    )


# ====================== SESSIONS ======================


def _attach_session_counts(sessions: list[Session]) -> None:
    """Attach player_count and finished non-cancelled match_count to a page of sessions without Cartesian joins."""
    if not sessions:
        return
    session_ids = [s.id for s in sessions]
    player_counts = dict(
        PlayerSession.objects.filter(session_id__in=session_ids)
        .values("session_id")
        .annotate(c=Count("id"))
        .values_list("session_id", "c")
    )
    match_counts = dict(
        Match.objects.filter(
            court__session_id__in=session_ids,
            finished=True,
            cancelled=False,
        )
        .values("court__session_id")
        .annotate(c=Count("id"))
        .values_list("court__session_id", "c")
    )
    for s in sessions:
        s.player_count = player_counts.get(s.id, 0)  # type: ignore[attr-defined]
        s.match_count = match_counts.get(s.id, 0)  # type: ignore[attr-defined]


def _clean_session_venue(raw: str | None) -> str:
    cleaned = (raw or "").strip() or "Main Hall"
    if len(cleaned) > MAX_VENUE_LENGTH:
        raise HttpError(400, f"Location name must be {MAX_VENUE_LENGTH} characters or fewer.")
    return cleaned


@router.get("/clubs/{slug}/sessions", auth=django_auth, response=SessionListOut)
def list_club_sessions(
    request,
    slug: str,
    scope: Literal["all", "upcoming", "past"] = "all",
    page: int = 1,
    page_size: int = 10,
):
    club, _ = require_club_member(request.user, slug)
    admin = is_club_admin(request.user, club)
    club_today = get_club_today(club)

    bounded_page = max(1, page)
    bounded_size = max(1, min(page_size, 50))

    qs = Session.objects.filter(club=club).select_related("club")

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

    total = qs.count()
    total_pages = max(1, math.ceil(total / bounded_size))
    effective_page = min(bounded_page, total_pages)
    offset = (effective_page - 1) * bounded_size
    page_sessions = list(qs[offset : offset + bounded_size])
    _attach_session_counts(page_sessions)

    viewer_player_id = (
        Player.objects.filter(club=club, account=request.user, archived=False)
        .values_list("id", flat=True)
        .first()
    )

    # Only load full sign-ups for non-past sessions on this page; past sessions only need the viewer's own row
    non_past_ids: list[int] = []
    past_ids: list[int] = []
    for s in page_sessions:
        if get_session_status(s, club_today=club_today) == "past":
            past_ids.append(s.id)
        else:
            non_past_ids.append(s.id)

    signups_by_session: dict[int, list[PlayerSession]] = defaultdict(list)
    skill_tiers: dict[int, SkillTier] | None = None
    if non_past_ids:
        skill_tiers = compute_club_skill_tiers(club.id)
        for ps in (
            PlayerSession.objects.filter(session_id__in=non_past_ids)
            .select_related("player")
            .order_by("player__name")
        ):
            signups_by_session[ps.session_id].append(ps)

    waitlist_by_session: dict[int, list[SessionWaitlistEntry]] = defaultdict(list)
    if non_past_ids:
        for entry in SessionWaitlistEntry.objects.filter(
            session_id__in=non_past_ids
        ).select_related("player"):
            waitlist_by_session[entry.session_id].append(entry)

    viewer_past_ps_by_session: dict[int, PlayerSession] = {}
    if past_ids and viewer_player_id is not None:
        for ps in PlayerSession.objects.filter(
            session_id__in=past_ids,
            player_id=viewer_player_id,
        ).select_related("player"):
            viewer_past_ps_by_session[ps.session_id] = ps

    items: list[SessionOut] = []
    for s in page_sessions:
        if s.id in signups_by_session or s.id in non_past_ids:
            items.append(
                serialize_session(
                    s,
                    viewer_player_id=viewer_player_id,
                    is_admin=admin,
                    club_today=club_today,
                    prefetched_player_sessions=signups_by_session.get(s.id, []),
                    prefetched_waitlist=waitlist_by_session.get(s.id, []),
                    include_roster=True,
                    skill_tiers=skill_tiers,
                )
            )
        else:
            items.append(
                serialize_session(
                    s,
                    viewer_player_id=viewer_player_id,
                    is_admin=admin,
                    club_today=club_today,
                    include_roster=False,
                    viewer_player_session=viewer_past_ps_by_session.get(s.id),
                )
            )

    return SessionListOut(
        items=items,
        total=total,
        page=effective_page,
        page_size=bounded_size,
        total_pages=total_pages,
        has_next=effective_page < total_pages,
        has_previous=effective_page > 1,
    )


@router.get(
    "/sessions/{session_uuid}/roster",
    auth=django_auth,
    response=list[SessionSignedUpPlayerOut],
)
def get_session_roster(request, session_uuid: UUID):
    """Return the signed-up players for a session."""
    session, _ = require_session_member(request.user, session_uuid)
    admin = is_club_admin(request.user, session.club)
    skill_tiers = compute_club_skill_tiers(session.club_id)
    player_sessions = (
        PlayerSession.objects.filter(session=session)
        .select_related("player")
        .order_by("player__name")
    )
    return [
        SessionSignedUpPlayerOut(
            player_id=ps.player_id,
            name=ps.player.name,
            gender=ps.player.gender,  # type: ignore[arg-type]
            skill_tier=skill_tiers.get(ps.player_id),
            player_session_id=ps.id if admin else None,
            paid=ps.paid if admin else None,
            payment_method=ps.payment_method if admin else None,  # type: ignore[arg-type]
        )
        for ps in player_sessions
    ]


@router.post("/clubs/{slug}/sessions", auth=django_auth, response={201: SessionOut})
def create_club_session(request, slug: str, payload: SessionCreateIn):
    club, _ = require_club_admin(request.user, slug)
    if payload.initial_courts < 0 or payload.initial_courts > club.max_courts:
        raise HttpError(400, f"initial_courts must be between 0 and {club.max_courts}.")
    if payload.max_players is not None and not (1 <= payload.max_players <= 500):
        raise HttpError(400, "max_players must be between 1 and 500.")
    if not (15 <= payload.duration_minutes <= 1440):
        raise HttpError(400, "duration_minutes must be between 15 and 1440.")
    if payload.court_count is not None and not (1 <= payload.court_count <= 50):
        raise HttpError(400, "court_count must be between 1 and 50.")

    if not club.session_signups_enabled and not payload.active:
        raise HttpError(
            400,
            "Enable future sessions & sign-ups in Club Settings to schedule upcoming sessions.",
        )

    venue = _clean_session_venue(payload.venue)
    signup_open = payload.signup_open if club.session_signups_enabled else False
    max_players = payload.max_players if club.session_signups_enabled else None
    court_count = (
        payload.court_count
        if payload.court_count is not None
        else (payload.initial_courts if payload.initial_courts > 0 else None)
    )

    if club.payments_enabled:
        if payload.price is not None:
            session_price = parse_session_price(payload.price, field_name="price")
        elif club.default_session_price is not None:
            session_price = club.default_session_price
        else:
            session_price = None
        session_payments_enabled = not (
            session_price is not None and session_price == Decimal("0.00")
        )
    else:
        session_price = None
        session_payments_enabled = False

    with transaction.atomic():
        session = Session.objects.create(
            club=club,
            date=payload.session_date or timezone.localdate(),
            start_time=payload.start_time,
            duration_minutes=payload.duration_minutes,
            court_count=court_count,
            venue=venue,
            active=payload.active,
            signup_open=signup_open,
            max_players=max_players,
            price=session_price,
            payments_enabled=session_payments_enabled,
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
        Player.objects.filter(club=club, account=request.user, archived=False)
        .values_list("id", flat=True)
        .first()
    )
    return Status(
        201,
        serialize_session(session, viewer_player_id=viewer_player_id, is_admin=True),
    )


@router.patch("/clubs/{slug}/sessions/{session_uuid}", auth=django_auth, response=SessionOut)
def update_club_session(request, slug: str, session_uuid: UUID, payload: SessionUpdateIn):
    club, _ = require_club_admin(request.user, slug)
    session = get_object_or_404(Session.objects.select_related("club"), uuid=session_uuid, club=club)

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
    if payload.duration_minutes is not None:
        if not (15 <= payload.duration_minutes <= 1440):
            raise HttpError(400, "duration_minutes must be between 15 and 1440.")
        session.duration_minutes = payload.duration_minutes
    if payload.clear_court_count:
        session.court_count = None
    elif payload.court_count is not None:
        if not (1 <= payload.court_count <= 50):
            raise HttpError(400, "court_count must be between 1 and 50.")
        session.court_count = payload.court_count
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
    if payload.clear_price:
        session.price = None
        if not club.payments_enabled:
            session.payments_enabled = False
    elif payload.price is not None:
        parsed_price = parse_session_price(payload.price, field_name="price")
        session.price = parsed_price
        if parsed_price is not None and parsed_price == Decimal("0.00"):
            session.payments_enabled = False
        elif club.payments_enabled:
            session.payments_enabled = True

    with transaction.atomic():
        session.save()
        if payload.save_venue and new_venue is not None:
            _maybe_save_club_venue(club, new_venue)
        promote_waitlist(session)

    _attach_session_counts([session])
    viewer_player_id = (
        Player.objects.filter(club=club, account=request.user, archived=False)
        .values_list("id", flat=True)
        .first()
    )
    return serialize_session(session, viewer_player_id=viewer_player_id, is_admin=True)


@router.post("/sessions/{session_uuid}/signup", auth=django_auth, response={201: SessionOut})
def signup_for_session(request, session_uuid: UUID):
    session, _ = require_session_member(request.user, session_uuid)
    return Status(201, signup_for_session_service(session, request.user))


@router.delete("/sessions/{session_uuid}/signup", auth=django_auth, response=SessionOut)
def cancel_session_signup(request, session_uuid: UUID):
    session, _ = require_session_member(request.user, session_uuid)
    return cancel_session_signup_service(session, request.user)


@router.get(
    "/sessions/{session_uuid}/transfer-candidates",
    auth=django_auth,
    response=list[TransferCandidateOut],
)
def get_transfer_candidates(request, session_uuid: UUID):
    session, _ = require_session_member(request.user, session_uuid)
    return list_transfer_candidates(session, request.user)


@router.post("/sessions/{session_uuid}/transfer", auth=django_auth, response=SessionOut)
def transfer_session_spot(request, session_uuid: UUID, payload: SessionTransferIn):
    session, _ = require_session_member(request.user, session_uuid)
    return transfer_session_spot_service(session, request.user, payload.to_player_id)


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
            Player.objects.filter(club=session.club, account=request.user, archived=False)
            .values_list("id", flat=True)
            .first()
        )
    return build_session_state(
        session,
        is_admin=admin,
        is_club_member=member,
        viewer_player_id=viewer_player_id,
    )


@router.get("/sessions/{session_uuid}/history", response=SessionMatchHistoryPageOut)
def get_session_history(
    request,
    session_uuid: UUID,
    page: int = 1,
    page_size: int = 25,
):
    """Return paginated finished match history for a session (most recent first)."""
    session = get_object_or_404(Session.objects.select_related("club"), uuid=session_uuid)
    return build_session_match_history_page(session, page=page, page_size=page_size)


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

    club_players = list(
        Player.objects.filter(club=session.club, id__in=payload.player_ids, archived=False)
    )
    if len(club_players) != len(set(payload.player_ids)):
        raise HttpError(404, "One or more players were not found in this club.")

    auto_paid = not session.payments_enabled
    skill_tiers = compute_club_skill_tiers(session.club_id)
    results: list[SessionPlayerOut] = []
    with transaction.atomic():
        for player in club_players:
            SessionWaitlistEntry.objects.filter(session=session, player=player).delete()
            ps, created = PlayerSession.objects.get_or_create(
                session=session,
                player=player,
                defaults={"paid": auto_paid},
            )
            if created:
                apply_payment_credit_if_any(session, ps)
            elif ps.pause:
                ps.pause = False
                ps.save(update_fields=["pause"])
            if (
                session.payments_enabled
                and session.club.payments_enabled
                and session.club.monzo_payments_enabled
            ):
                ensure_payment_reference(ps)
            results.append(
                SessionPlayerOut(
                    player_session_id=ps.id,
                    player_id=player.id,
                    name=player.name,
                    gender=player.gender,  # type: ignore[arg-type]
                    mu=player.mu,
                    skill_tier=skill_tiers.get(player.id),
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

    skill_tiers = compute_club_skill_tiers(session.club_id)
    return SessionPlayerOut(
        player_session_id=ps.id,
        player_id=ps.player_id,
        name=ps.player.name,
        gender=ps.player.gender,  # type: ignore[arg-type]
        mu=ps.player.mu,
        skill_tier=skill_tiers.get(ps.player_id),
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
            skill_tiers = compute_club_skill_tiers(session.club_id)
            return Status(
                201,
                PairOut(
                    id=gpair.id,
                    kind="gender",
                    player1_session_id=p1_s.id,
                    player1_name=p1_s.player.name,
                    player1_gender=p1_s.player.gender,  # type: ignore[arg-type]
                    player1_skill_tier=skill_tiers.get(p1_s.player_id),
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
        skill_tiers = compute_club_skill_tiers(session.club_id)
        return Status(
            201,
            PairOut(
                id=pair.id,
                kind="pair",
                player1_session_id=p1_s.id,
                player1_name=p1_s.player.name,
                player1_gender=p1_s.player.gender,  # type: ignore[arg-type]
                player1_skill_tier=skill_tiers.get(p1_s.player_id),
                player2_session_id=p2_s.id,
                player2_name=p2_s.player.name,
                player2_gender=p2_s.player.gender,  # type: ignore[arg-type]
                player2_skill_tier=skill_tiers.get(p2_s.player_id),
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
    q: str | None = None,
    page: int = 1,
    page_size: int = 50,
):
    club, _ = require_club_admin(request.user, slug)
    if not club.payments_enabled:
        raise HttpError(403, "Payments are disabled for this club. Enable them in Club Settings.")
    return build_payment_report(
        club,
        year=year,
        month=month,
        unpaid_only=unpaid_only,
        q=q,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/clubs/{slug}/payments/{player_session_id}/toggle",
    auth=django_auth,
    response=TogglePaymentOut,
)
def toggle_payment(request, slug: str, player_session_id: int):
    club, _ = require_club_admin(request.user, slug)
    if not club.payments_enabled:
        raise HttpError(403, "Payments are disabled for this club. Enable them in Club Settings.")
    ps = get_object_or_404(
        PlayerSession,
        id=player_session_id,
        session__club=club,
    )
    ps.paid = not ps.paid
    if ps.paid:
        ps.paid_at = timezone.now()
        ps.payment_method = PlayerSession.PaymentMethod.MANUAL
        ps.save(update_fields=["paid", "paid_at", "payment_method"])
    else:
        ps.paid_at = None
        ps.payment_method = ""
        ps.monzo_transaction_id = ""
        ps.save(update_fields=["paid", "paid_at", "payment_method", "monzo_transaction_id"])
        SessionPaymentCredit.objects.filter(
            session_id=ps.session_id,
            player_id=ps.player_id,
        ).delete()
    return TogglePaymentOut(
        player_session_id=ps.id,
        paid=ps.paid,
        payment_method=ps.payment_method,  # type: ignore[arg-type]
        paid_at=ps.paid_at,
    )


# ====================== MONZO WEBHOOKS & DEVELOPER API ======================


@router.post(
    "/clubs/{slug}/monzo/rotate-webhook-secret",
    auth=django_auth,
    response=ClubSettingsOut,
)
def rotate_monzo_webhook_secret(request, slug: str):
    club, _ = require_club_admin(request.user, slug)
    rotate_club_webhook_secret(club)
    return _serialize_club_settings(club, request=request)


@router.post(
    "/clubs/{slug}/monzo/register-webhook",
    auth=django_auth,
    response=MonzoWebhookRegisterOut,
)
def register_monzo_webhook(request, slug: str, payload: MonzoWebhookRegisterIn):
    club, _ = require_club_admin(request.user, slug)
    ensure_club_webhook_secret(club)
    webhook_url = _build_club_monzo_webhook_url(club, request)
    assert webhook_url is not None
    result = register_club_monzo_webhook(
        club,
        access_token=payload.access_token,
        webhook_url=webhook_url,
        account_id=payload.account_id,
    )
    return MonzoWebhookRegisterOut(
        webhook_id=result.webhook_id,
        account_id=result.account_id,
        webhook_url=result.webhook_url,
        already_registered=result.already_registered,
    )


@router.post(
    "/clubs/{slug}/monzo/disconnect-webhook",
    auth=django_auth,
    response=ClubSettingsOut,
)
def disconnect_monzo_webhook(
    request,
    slug: str,
    payload: MonzoWebhookDisconnectIn | None = None,
):
    club, _ = require_club_admin(request.user, slug)
    disconnect_club_monzo_webhook(
        club,
        access_token=payload.access_token if payload is not None else None,
        rotate_secret=payload.rotate_secret if payload is not None else True,
    )
    return _serialize_club_settings(club, request=request)


@router.get(
    "/clubs/{slug}/monzo/events",
    auth=django_auth,
    response=list[MonzoWebhookEventOut],
)
def list_monzo_webhook_events(request, slug: str, limit: int = 20):
    club, _ = require_club_admin(request.user, slug)
    bounded = max(1, min(limit, 50))
    events = (
        MonzoWebhookEvent.objects.filter(club=club)
        .select_related("matched_player_session__player")
        .order_by("-received_at", "-id")[:bounded]
    )
    return [
        MonzoWebhookEventOut(
            id=ev.id,
            event_type=ev.event_type,
            monzo_transaction_id=ev.monzo_transaction_id,
            monzo_account_id=ev.monzo_account_id,
            amount_pence=ev.amount_pence,
            currency=ev.currency,
            reference_text=ev.reference_text,
            status=ev.status,
            detail=ev.detail,
            matched_player_name=(
                ev.matched_player_session.player.name if ev.matched_player_session else None
            ),
            received_at=ev.received_at,
        )
        for ev in events
    ]


@router.post("/clubs/{slug}/webhooks/monzo/{webhook_secret}", response=MonzoWebhookReceiveOut)
def receive_monzo_webhook(request, slug: str, webhook_secret: str):
    """
    Per-club Monzo webhook endpoint.
    Scoped to a single club via `{slug}` and authenticated by the club's unguessable
    `{webhook_secret}` token (Monzo does not sign webhook requests with an HMAC header).
    """
    token = webhook_secret.strip()
    if not token:
        raise HttpError(404, "Webhook not found.")

    club = Club.objects.filter(slug=slug, monzo_webhook_secret=token).first()
    if club is None or not club.monzo_webhook_secret or not hmac.compare_digest(
        club.monzo_webhook_secret, token
    ):
        raise HttpError(404, "Webhook not found.")

    try:
        raw_body = request.body.decode("utf-8") if request.body else "{}"
        payload = json.loads(raw_body)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HttpError(400, "Invalid JSON payload.") from exc

    if not isinstance(payload, dict):
        raise HttpError(400, "Webhook payload must be a JSON object.")

    result = process_monzo_webhook(club, payload)
    return MonzoWebhookReceiveOut(
        status=result.status,
        detail=result.detail,
        duplicate=result.duplicate,
    )
