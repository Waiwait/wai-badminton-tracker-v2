import hmac
import math
import secrets
from datetime import datetime
from typing import Literal
from urllib.parse import urlencode

from django.contrib.auth import login, logout
from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.http import HttpResponseRedirect
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from ninja import Router, Schema, Status
from ninja.errors import HttpError
from ninja.security import django_auth

from tracker.models import Player, Session

from .auth_services import (
    AuthServiceError,
    build_google_authorize_url,
    exchange_google_code,
    extract_google_identity,
    generate_pkce_pair,
    get_app_base_url,
    get_google_redirect_uri,
    get_or_create_google_account,
    is_email_login_enabled,
    is_google_oauth_enabled,
    redeem_club_invite,
    request_email_login,
    resolve_active_invite_club,
    sanitize_next_path,
    verify_email_code,
    verify_magic_link,
)
from .models import (
    Account,
    Club,
    ClubMembership,
    ensure_superadmin_in_admins_club,
    generate_invite_token,
)
from .permissions import require_club_admin, require_club_creator, require_superadmin

router = Router()
GOOGLE_OAUTH_SESSION_KEY = "google_oauth_state"


# ---- Schemas ----


class AuthConfigOut(Schema):
    google_enabled: bool
    email_enabled: bool


class EmailLoginRequestIn(Schema):
    email: str
    invite_token: str | None = None
    next: str | None = None


class EmailLoginRequestOut(Schema):
    status: str
    expires_in_seconds: int


class EmailLoginVerifyIn(Schema):
    token: str | None = None
    email: str | None = None
    code: str | None = None
    invite_token: str | None = None


class InviteInfoOut(Schema):
    club_name: str
    club_slug: str
    is_admin_club: bool = False
    grants_club_creator: bool = False


class ClubInviteOut(Schema):
    invite_enabled: bool
    invite_token: str | None = None
    invite_url: str | None = None


class ClubInviteUpdateIn(Schema):
    invite_enabled: bool


class AccountUpdateIn(Schema):
    display_name: str


class ClubSummaryOut(Schema):
    id: int
    name: str
    slug: str
    max_courts: int
    timezone: str
    is_admin_club: bool = False
    session_signups_enabled: bool = False
    payments_enabled: bool = False
    monzo_payments_enabled: bool = False


class LinkedPlayerOut(Schema):
    id: int
    name: str
    verified: bool


class MembershipOut(Schema):
    id: int
    role: str
    status: str
    club: ClubSummaryOut
    linked_player: LinkedPlayerOut | None = None


class AccountOut(Schema):
    id: int
    email: str
    display_name: str
    email_verified: bool
    is_superuser: bool
    can_create_clubs: bool
    invited_club_slug: str | None = None
    memberships: list[MembershipOut] = []


class ClubCreateIn(Schema):
    name: str
    slug: str | None = None
    max_courts: int = 4
    timezone: str = "Europe/London"


class ClubMemberAdminOut(Schema):
    id: int
    account_id: int
    email: str
    display_name: str
    role: str
    status: str
    linked_player: LinkedPlayerOut | None = None


class ClubMemberListOut(Schema):
    items: list[ClubMemberAdminOut]
    total: int
    pending_count: int = 0
    page: int
    page_size: int
    total_pages: int
    has_next: bool
    has_previous: bool


class ReviewMembershipIn(Schema):
    action: Literal["approve", "reject"]
    role: Literal["member", "admin"] | None = None
    player_id: int | None = None


class LinkPlayerIn(Schema):
    player_id: int | None = None


class UpdateMembershipRoleIn(Schema):
    role: Literal["member", "admin"]


class UserClubBriefOut(Schema):
    club_id: int
    club_name: str
    club_slug: str
    role: str
    status: str


class GlobalUserAdminOut(Schema):
    id: int
    email: str
    display_name: str
    email_verified: bool
    is_active: bool
    is_superuser: bool
    can_create_clubs: bool
    date_joined: datetime
    last_login: datetime | None = None
    clubs: list[UserClubBriefOut] = []


class GlobalUserListOut(Schema):
    items: list[GlobalUserAdminOut]
    total: int
    total_users: int
    club_creator_count: int
    superadmin_count: int
    page: int
    page_size: int
    total_pages: int
    has_next: bool
    has_previous: bool


class GlobalUserUpdateIn(Schema):
    can_create_clubs: bool | None = None
    is_superuser: bool | None = None
    is_active: bool | None = None


class GlobalClubAdminOut(Schema):
    id: int
    name: str
    slug: str
    max_courts: int
    timezone: str
    is_admin_club: bool = False
    created_at: datetime
    member_count: int
    player_count: int
    session_count: int
    owners: list[str] = []


class GlobalClubListOut(Schema):
    items: list[GlobalClubAdminOut]
    total: int
    page: int
    page_size: int
    total_pages: int
    has_next: bool
    has_previous: bool


# ---- Serialization helpers ----


def _serialize_club_summary(club: Club) -> ClubSummaryOut:
    return ClubSummaryOut(
        id=club.id,
        name=club.name,
        slug=club.slug,
        max_courts=club.max_courts,
        timezone=club.timezone,
        is_admin_club=club.is_admin_club,
        session_signups_enabled=club.session_signups_enabled,
        payments_enabled=club.payments_enabled,
        monzo_payments_enabled=club.monzo_payments_enabled,
    )


def _serialize_club_invite(club: Club, request) -> ClubInviteOut:
    base = get_app_base_url(request)
    token = club.invite_token if club.invite_enabled and club.invite_token else None
    url = f"{base}/invite/{token}" if token else None
    return ClubInviteOut(
        invite_enabled=club.invite_enabled,
        invite_token=token,
        invite_url=url,
    )


def _serialize_account(
    account: Account,
    *,
    invited_club_slug: str | None = None,
) -> AccountOut:
    if account.is_superuser:
        # Superusers created outside the API (createsuperuser, admin, DB flag) never went
        # through promotion, so make sure they are owners of the admins club.
        ensure_superadmin_in_admins_club(account)
    memberships = (
        ClubMembership.objects.filter(account=account)
        .select_related("club")
        .order_by("club__name")
    )
    linked_by_club = {
        p.club_id: p
        for p in Player.objects.filter(account=account, archived=False).only(
            "id", "club_id", "name", "verified"
        )
    }

    membership_items = []
    for m in memberships:
        linked = linked_by_club.get(m.club_id)
        membership_items.append(
            MembershipOut(
                id=m.id,
                role=m.role,
                status=m.status,
                club=_serialize_club_summary(m.club),
                linked_player=(
                    LinkedPlayerOut(id=linked.id, name=linked.name, verified=linked.verified)
                    if linked
                    else None
                ),
            )
        )

    return AccountOut(
        id=account.id,
        email=account.email,
        display_name=account.display_name,
        email_verified=account.email_verified,
        is_superuser=account.is_superuser,
        can_create_clubs=account.has_club_creation_permission,
        invited_club_slug=invited_club_slug,
        memberships=membership_items,
    )


def _serialize_global_user(account: Account) -> GlobalUserAdminOut:
    memberships = sorted(
        account.club_memberships.all(),
        key=lambda m: (m.club.name.lower(), m.id),
    )
    return GlobalUserAdminOut(
        id=account.id,
        email=account.email,
        display_name=account.display_name,
        email_verified=account.email_verified,
        is_active=account.is_active,
        is_superuser=account.is_superuser,
        can_create_clubs=account.has_club_creation_permission,
        date_joined=account.date_joined,
        last_login=account.last_login,
        clubs=[
            UserClubBriefOut(
                club_id=m.club_id,
                club_name=m.club.name,
                club_slug=m.club.slug,
                role=m.role,
                status=m.status,
            )
            for m in memberships
        ],
    )


def _serialize_club_member(
    membership: ClubMembership,
    linked_player: Player | None,
) -> ClubMemberAdminOut:
    return ClubMemberAdminOut(
        id=membership.id,
        account_id=membership.account_id,
        email=membership.account.email,
        display_name=membership.account.display_name,
        role=membership.role,
        status=membership.status,
        linked_player=(
            LinkedPlayerOut(
                id=linked_player.id,
                name=linked_player.name,
                verified=linked_player.verified,
            )
            if linked_player
            else None
        ),
    )


def _link_player_to_account(club: Club, account: Account, player_id: int | None) -> Player | None:
    """Link (or unlink when player_id is None) a club Player profile to an Account."""
    existing = Player.objects.filter(club=club, account=account).first()

    if player_id is None:
        if existing is not None:
            existing.account = None
            existing.verified = False
            existing.save(update_fields=["account", "verified"])
        return None

    target = Player.objects.filter(club=club, id=player_id, archived=False).first()
    if target is None:
        raise HttpError(404, "Player not found in this club.")

    if target.account_id is not None and target.account_id != account.id:
        raise HttpError(409, "That player profile is already linked to another account.")

    if existing is not None and existing.id != target.id:
        existing.account = None
        existing.verified = False
        existing.save(update_fields=["account", "verified"])

    target.account = account
    target.verified = True
    target.save(update_fields=["account", "verified"])
    return target


# ---- Auth endpoints (passwordless email + Google OAuth only) ----


def _login_session(request, account: Account) -> None:
    login(request, account, backend="django.contrib.auth.backends.ModelBackend")


def _login_error_redirect(request, error_code: str) -> HttpResponseRedirect:
    base = get_app_base_url(request)
    return HttpResponseRedirect(f"{base}/login?{urlencode({'error': error_code})}")


@router.get("/csrf")
def csrf_token(request):
    return {"csrfToken": get_token(request)}


@router.get("/auth-config", response=AuthConfigOut)
def auth_config(request):
    return AuthConfigOut(
        google_enabled=is_google_oauth_enabled(),
        email_enabled=is_email_login_enabled(),
    )


@router.post("/email/request", response=EmailLoginRequestOut)
def email_login_request(request, payload: EmailLoginRequestIn):
    try:
        _, expires_in = request_email_login(
            payload.email,
            get_app_base_url(request),
            invite_token=payload.invite_token,
            next_path=payload.next,
        )
    except AuthServiceError as exc:
        raise HttpError(exc.status_code, exc.detail) from exc
    return EmailLoginRequestOut(status="sent", expires_in_seconds=expires_in)


@router.post("/email/verify", response=AccountOut)
def email_login_verify(request, payload: EmailLoginVerifyIn):
    try:
        if payload.token:
            account, invited_club = verify_magic_link(payload.token)
        elif payload.email and payload.code:
            account, invited_club = verify_email_code(
                payload.email,
                payload.code,
                invite_token=payload.invite_token,
            )
        else:
            raise AuthServiceError(
                400,
                "Provide either a magic-link token or both email and verification code.",
                "missing_credentials",
            )
    except AuthServiceError as exc:
        raise HttpError(exc.status_code, exc.detail) from exc

    _login_session(request, account)
    return _serialize_account(
        account,
        invited_club_slug=invited_club.slug if invited_club is not None else None,
    )


@router.get("/google/start")
def google_oauth_start(request, next: str | None = None, invite: str | None = None):
    if not is_google_oauth_enabled():
        return _login_error_redirect(request, "google_not_configured")

    invite_token = invite.strip() if invite and invite.strip() else None
    if invite_token:
        try:
            resolve_active_invite_club(invite_token)
        except AuthServiceError as exc:
            return _login_error_redirect(request, exc.error_code)

    state = secrets.token_urlsafe(32)
    code_verifier, code_challenge = generate_pkce_pair()
    redirect_uri = get_google_redirect_uri(request)
    safe_next = sanitize_next_path(next)

    request.session[GOOGLE_OAUTH_SESSION_KEY] = {
        "state": state,
        "code_verifier": code_verifier,
        "redirect_uri": redirect_uri,
        "next": safe_next,
        "invite_token": invite_token,
    }
    authorize_url = build_google_authorize_url(
        state=state,
        code_challenge=code_challenge,
        redirect_uri=redirect_uri,
    )
    return HttpResponseRedirect(authorize_url)


@router.get("/google/callback")
def google_oauth_callback(
    request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
):
    saved = request.session.pop(GOOGLE_OAUTH_SESSION_KEY, None)

    if error:
        code_param = "google_cancelled" if error == "access_denied" else "google_failed"
        return _login_error_redirect(request, code_param)

    if not is_google_oauth_enabled():
        return _login_error_redirect(request, "google_not_configured")

    if (
        not isinstance(saved, dict)
        or not code
        or not state
        or not isinstance(saved.get("state"), str)
        or not hmac.compare_digest(saved["state"], state)
    ):
        return _login_error_redirect(request, "google_state_mismatch")

    invite_token = saved.get("invite_token")
    invite_club: Club | None = None
    try:
        if isinstance(invite_token, str) and invite_token.strip():
            invite_club = resolve_active_invite_club(invite_token)
        token_response = exchange_google_code(
            code=code,
            code_verifier=str(saved.get("code_verifier", "")),
            redirect_uri=str(saved.get("redirect_uri") or get_google_redirect_uri(request)),
        )
        identity = extract_google_identity(token_response)
        account = get_or_create_google_account(identity, invite_club=invite_club)
    except AuthServiceError as exc:
        return _login_error_redirect(request, exc.error_code)

    _login_session(request, account)
    next_path = sanitize_next_path(saved.get("next"))
    if invite_club is not None and next_path == "/":
        next_path = "/onboarding" if invite_club.is_admin_club else f"/c/{invite_club.slug}/sessions"
    base = get_app_base_url(request)
    return HttpResponseRedirect(f"{base}{next_path}")


@router.post("/logout", auth=django_auth)
def logout_view(request):
    logout(request)
    return {"status": "ok"}


@router.get("/me", auth=django_auth, response=AccountOut)
def me(request):
    return _serialize_account(request.user)


@router.patch("/me", auth=django_auth, response=AccountOut)
def update_me(request, payload: AccountUpdateIn):
    display_name = payload.display_name.strip()
    if len(display_name) > 120:
        raise HttpError(400, "Display name must be 120 characters or fewer.")
    request.user.display_name = display_name
    request.user.save(update_fields=["display_name"])
    return _serialize_account(request.user)


# ---- Club invite endpoints ----


@router.get("/invites/{invite_token}", response=InviteInfoOut)
def get_invite_info(request, invite_token: str):
    try:
        club = resolve_active_invite_club(invite_token)
    except AuthServiceError as exc:
        raise HttpError(exc.status_code, exc.detail) from exc
    if club is None:
        raise HttpError(404, "This invite link is invalid or has been disabled.")
    return InviteInfoOut(
        club_name=club.name,
        club_slug=club.slug,
        is_admin_club=club.is_admin_club,
        grants_club_creator=club.is_admin_club,
    )


@router.post("/invites/{invite_token}/accept", auth=django_auth, response=AccountOut)
def accept_invite(request, invite_token: str):
    try:
        club = resolve_active_invite_club(invite_token)
    except AuthServiceError as exc:
        raise HttpError(exc.status_code, exc.detail) from exc
    if club is None:
        raise HttpError(404, "This invite link is invalid or has been disabled.")
    redeem_club_invite(request.user, club)
    return _serialize_account(request.user, invited_club_slug=club.slug)


@router.get("/clubs/{slug}/invite", auth=django_auth, response=ClubInviteOut)
def get_club_invite(request, slug: str):
    club, _ = require_club_admin(request.user, slug)
    if club.invite_enabled and not club.invite_token:
        club.invite_token = generate_invite_token()
        club.save(update_fields=["invite_token"])
    return _serialize_club_invite(club, request)


@router.patch("/clubs/{slug}/invite", auth=django_auth, response=ClubInviteOut)
def update_club_invite(request, slug: str, payload: ClubInviteUpdateIn):
    club, _ = require_club_admin(request.user, slug)
    club.invite_enabled = payload.invite_enabled
    updates = ["invite_enabled"]
    if club.invite_enabled and not club.invite_token:
        club.invite_token = generate_invite_token()
        updates.append("invite_token")
    club.save(update_fields=updates)
    return _serialize_club_invite(club, request)


@router.post("/clubs/{slug}/invite/rotate", auth=django_auth, response=ClubInviteOut)
def rotate_club_invite(request, slug: str):
    club, _ = require_club_admin(request.user, slug)
    club.invite_token = generate_invite_token()
    club.invite_enabled = True
    club.save(update_fields=["invite_token", "invite_enabled"])
    return _serialize_club_invite(club, request)


# ---- Club creation & join-request endpoints ----


@router.post("/clubs", auth=django_auth, response={201: ClubSummaryOut})
def create_club(request, payload: ClubCreateIn):
    require_club_creator(request.user)

    name = payload.name.strip()
    if not name:
        raise HttpError(400, "Club name is required.")

    raw_slug = payload.slug.strip() if payload.slug else name
    slug = slugify(raw_slug)
    if not slug:
        raise HttpError(400, "A valid club slug is required.")

    if payload.max_courts < 1 or payload.max_courts > 50:
        raise HttpError(400, "max_courts must be between 1 and 50.")

    try:
        with transaction.atomic():
            club = Club.objects.create(
                name=name,
                slug=slug,
                max_courts=payload.max_courts,
                timezone=payload.timezone.strip() or "Europe/London",
            )
            ClubMembership.objects.create(
                club=club,
                account=request.user,
                role=ClubMembership.Role.OWNER,
                status=ClubMembership.Status.APPROVED,
            )
    except IntegrityError as exc:
        raise HttpError(409, f"Club slug '{slug}' is already taken.") from exc

    return Status(201, _serialize_club_summary(club))


@router.post("/clubs/{slug}/join", auth=django_auth, response={201: MembershipOut})
def request_join_club(request, slug: str):
    club = get_object_or_404(Club, slug=slug)
    if club.is_admin_club:
        raise HttpError(403, "Joining this club requires a direct invite link.")
    existing = ClubMembership.objects.filter(club=club, account=request.user).first()

    if existing is not None:
        if existing.status == ClubMembership.Status.APPROVED:
            raise HttpError(409, "You are already a member of this club.")
        if existing.status == ClubMembership.Status.PENDING:
            raise HttpError(409, "You already have a pending join request for this club.")
        # Allow re-requesting if previously rejected
        existing.status = ClubMembership.Status.PENDING
        existing.role = ClubMembership.Role.MEMBER
        existing.save(update_fields=["status", "role", "updated_at"])
        membership = existing
    else:
        membership = ClubMembership.objects.create(
            club=club,
            account=request.user,
            role=ClubMembership.Role.MEMBER,
            status=ClubMembership.Status.PENDING,
        )

    return Status(
        201,
        MembershipOut(
            id=membership.id,
            role=membership.role,
            status=membership.status,
            club=_serialize_club_summary(club),
            linked_player=None,
        ),
    )


@router.get("/clubs/{slug}/memberships", auth=django_auth, response=ClubMemberListOut)
def list_club_memberships(
    request,
    slug: str,
    status: str | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 50,
):
    club, _ = require_club_admin(request.user, slug)
    bounded_page = max(1, page)
    bounded_size = max(1, min(page_size, 200))

    pending_count = ClubMembership.objects.filter(
        club=club,
        status=ClubMembership.Status.PENDING,
    ).count()

    qs = ClubMembership.objects.filter(club=club).select_related("account").order_by(
        "-created_at", "-id"
    )
    if status:
        if status not in ClubMembership.Status.values:
            raise HttpError(400, f"Invalid status '{status}'.")
        qs = qs.filter(status=status)
    if q and q.strip():
        term = q.strip()
        qs = qs.filter(
            Q(account__email__icontains=term) | Q(account__display_name__icontains=term)
        )

    total = qs.count()
    total_pages = max(1, math.ceil(total / bounded_size))
    effective_page = min(bounded_page, total_pages)
    offset = (effective_page - 1) * bounded_size
    page_memberships = list(qs[offset : offset + bounded_size])

    account_ids = [m.account_id for m in page_memberships]
    linked_by_account = (
        {
            p.account_id: p
            for p in Player.objects.filter(
                club=club,
                account_id__in=account_ids,
                archived=False,
            ).only("id", "account_id", "name", "verified")
        }
        if account_ids
        else {}
    )

    return ClubMemberListOut(
        items=[
            _serialize_club_member(m, linked_by_account.get(m.account_id))
            for m in page_memberships
        ],
        total=total,
        pending_count=pending_count,
        page=effective_page,
        page_size=bounded_size,
        total_pages=total_pages,
        has_next=effective_page < total_pages,
        has_previous=effective_page > 1,
    )


@router.post(
    "/clubs/{slug}/memberships/{membership_id}/review",
    auth=django_auth,
    response=ClubMemberAdminOut,
)
def review_membership(
    request,
    slug: str,
    membership_id: int,
    payload: ReviewMembershipIn,
):
    club, _ = require_club_admin(request.user, slug)
    membership = get_object_or_404(
        ClubMembership.objects.select_related("account"),
        id=membership_id,
        club=club,
    )

    if membership.role == ClubMembership.Role.OWNER:
        raise HttpError(400, "Club owner membership cannot be modified here.")

    with transaction.atomic():
        linked_player = Player.objects.filter(
            club=club,
            account=membership.account,
            archived=False,
        ).first()

        if payload.action == "approve":
            membership.status = ClubMembership.Status.APPROVED
            if payload.role is not None:
                membership.role = payload.role
            membership.save(update_fields=["status", "role", "updated_at"])

            if payload.player_id is not None:
                linked_player = _link_player_to_account(
                    club, membership.account, payload.player_id
                )
        else:
            membership.status = ClubMembership.Status.REJECTED
            membership.save(update_fields=["status", "updated_at"])

    return _serialize_club_member(membership, linked_player)


@router.post(
    "/clubs/{slug}/memberships/{membership_id}/link-player",
    auth=django_auth,
    response=ClubMemberAdminOut,
)
def link_member_player(
    request,
    slug: str,
    membership_id: int,
    payload: LinkPlayerIn,
):
    club, _ = require_club_admin(request.user, slug)
    membership = get_object_or_404(
        ClubMembership.objects.select_related("account"),
        id=membership_id,
        club=club,
    )

    if membership.status != ClubMembership.Status.APPROVED:
        raise HttpError(400, "Only approved club members can be linked to a player profile.")

    with transaction.atomic():
        linked_player = _link_player_to_account(club, membership.account, payload.player_id)

    return _serialize_club_member(membership, linked_player)


@router.patch(
    "/clubs/{slug}/memberships/{membership_id}",
    auth=django_auth,
    response=ClubMemberAdminOut,
)
def update_club_membership(
    request,
    slug: str,
    membership_id: int,
    payload: UpdateMembershipRoleIn,
):
    club, _ = require_club_admin(request.user, slug)
    membership = get_object_or_404(
        ClubMembership.objects.select_related("account"),
        id=membership_id,
        club=club,
    )

    if membership.role == ClubMembership.Role.OWNER:
        raise HttpError(400, "Club owner membership cannot be modified here.")
    if membership.account_id == request.user.id:
        raise HttpError(400, "You cannot change your own club role.")
    if membership.status != ClubMembership.Status.APPROVED:
        raise HttpError(400, "Only approved club members can have their role changed.")

    membership.role = payload.role
    membership.save(update_fields=["role", "updated_at"])
    linked_player = Player.objects.filter(
        club=club,
        account=membership.account,
        archived=False,
    ).first()
    return _serialize_club_member(membership, linked_player)


@router.delete(
    "/clubs/{slug}/memberships/{membership_id}",
    auth=django_auth,
)
def remove_club_membership(request, slug: str, membership_id: int):
    club, _ = require_club_admin(request.user, slug)
    membership = get_object_or_404(
        ClubMembership.objects.select_related("account"),
        id=membership_id,
        club=club,
    )

    if membership.role == ClubMembership.Role.OWNER:
        raise HttpError(400, "Club owner membership cannot be removed.")
    if membership.account_id == request.user.id:
        raise HttpError(400, "You cannot remove your own club membership.")

    with transaction.atomic():
        _link_player_to_account(club, membership.account, None)
        membership.delete()

    return {"status": "ok"}


# ---- Global Superadmin endpoints ----


@router.get("/admin/users", auth=django_auth, response=GlobalUserListOut)
def list_global_users(
    request,
    q: str | None = None,
    role_filter: Literal["all", "club_creators", "superadmins", "regular"] = "all",
    page: int = 1,
    page_size: int = 25,
):
    require_superadmin(request.user)
    bounded_page = max(1, page)
    bounded_size = max(1, min(page_size, 100))

    kpis = Account.objects.aggregate(
        total_users=Count("id"),
        club_creator_count=Count("id", filter=Q(is_superuser=True) | Q(can_create_clubs=True)),
        superadmin_count=Count("id", filter=Q(is_superuser=True)),
    )

    qs = Account.objects.order_by("-is_superuser", "-can_create_clubs", "-date_joined", "email")
    if role_filter == "superadmins":
        qs = qs.filter(is_superuser=True)
    elif role_filter == "club_creators":
        qs = qs.filter(is_superuser=False, can_create_clubs=True)
    elif role_filter == "regular":
        qs = qs.filter(is_superuser=False, can_create_clubs=False)

    if q and q.strip():
        term = q.strip()
        qs = qs.filter(Q(email__icontains=term) | Q(display_name__icontains=term))

    total = qs.count()
    total_pages = max(1, math.ceil(total / bounded_size))
    effective_page = min(bounded_page, total_pages)
    offset = (effective_page - 1) * bounded_size
    page_accounts = list(
        qs.prefetch_related("club_memberships__club")[offset : offset + bounded_size]
    )

    return GlobalUserListOut(
        items=[_serialize_global_user(account) for account in page_accounts],
        total=total,
        total_users=int(kpis["total_users"] or 0),
        club_creator_count=int(kpis["club_creator_count"] or 0),
        superadmin_count=int(kpis["superadmin_count"] or 0),
        page=effective_page,
        page_size=bounded_size,
        total_pages=total_pages,
        has_next=effective_page < total_pages,
        has_previous=effective_page > 1,
    )


@router.patch("/admin/users/{user_id}", auth=django_auth, response=GlobalUserAdminOut)
def update_global_user(request, user_id: int, payload: GlobalUserUpdateIn):
    require_superadmin(request.user)
    target = get_object_or_404(
        Account.objects.prefetch_related("club_memberships__club"),
        id=user_id,
    )

    if target.id == request.user.id:
        if payload.is_superuser is False:
            raise HttpError(400, "You cannot remove your own superadmin privileges.")
        if payload.is_active is False:
            raise HttpError(400, "You cannot deactivate your own account.")

    update_fields: list[str] = []

    if payload.is_superuser is not None:
        target.is_superuser = payload.is_superuser
        target.is_staff = payload.is_superuser
        update_fields.extend(["is_superuser", "is_staff"])
        if payload.is_superuser and not target.can_create_clubs:
            target.can_create_clubs = True
            update_fields.append("can_create_clubs")

    if payload.can_create_clubs is not None:
        if target.is_superuser and payload.can_create_clubs is False:
            raise HttpError(400, "Superadmins always have permission to create clubs.")
        target.can_create_clubs = payload.can_create_clubs
        if "can_create_clubs" not in update_fields:
            update_fields.append("can_create_clubs")

    if payload.is_active is not None:
        target.is_active = payload.is_active
        update_fields.append("is_active")

    if update_fields:
        target.save(update_fields=update_fields)
    if payload.is_superuser is True:
        ensure_superadmin_in_admins_club(target)
        target = Account.objects.prefetch_related("club_memberships__club").get(id=target.id)

    return _serialize_global_user(target)


@router.get("/admin/clubs", auth=django_auth, response=GlobalClubListOut)
def list_global_clubs(
    request,
    q: str | None = None,
    page: int = 1,
    page_size: int = 25,
):
    require_superadmin(request.user)
    bounded_page = max(1, page)
    bounded_size = max(1, min(page_size, 100))

    qs = Club.objects.order_by("-is_admin_club", "-created_at", "name", "id")
    if q and q.strip():
        term = q.strip()
        qs = qs.filter(
            Q(name__icontains=term)
            | Q(slug__icontains=term)
            | Q(
                memberships__role=ClubMembership.Role.OWNER,
                memberships__status=ClubMembership.Status.APPROVED,
                memberships__account__email__icontains=term,
            )
        ).distinct()

    total = qs.count()
    total_pages = max(1, math.ceil(total / bounded_size))
    effective_page = min(bounded_page, total_pages)
    offset = (effective_page - 1) * bounded_size
    page_clubs = list(qs[offset : offset + bounded_size])
    club_ids = [c.id for c in page_clubs]

    member_counts: dict[int, int] = {}
    player_counts: dict[int, int] = {}
    session_counts: dict[int, int] = {}
    owners_by_club: dict[int, list[str]] = {cid: [] for cid in club_ids}

    if club_ids:
        member_counts = dict(
            ClubMembership.objects.filter(
                club_id__in=club_ids,
                status=ClubMembership.Status.APPROVED,
            )
            .values("club_id")
            .annotate(c=Count("id"))
            .values_list("club_id", "c")
        )
        player_counts = dict(
            Player.objects.filter(club_id__in=club_ids, archived=False)
            .values("club_id")
            .annotate(c=Count("id"))
            .values_list("club_id", "c")
        )
        session_counts = dict(
            Session.objects.filter(club_id__in=club_ids)
            .values("club_id")
            .annotate(c=Count("id"))
            .values_list("club_id", "c")
        )
        for cid, owner_email in (
            ClubMembership.objects.filter(
                club_id__in=club_ids,
                role=ClubMembership.Role.OWNER,
                status=ClubMembership.Status.APPROVED,
            )
            .order_by("id")
            .values_list("club_id", "account__email")
        ):
            owners_by_club[cid].append(owner_email)

    return GlobalClubListOut(
        items=[
            GlobalClubAdminOut(
                id=club.id,
                name=club.name,
                slug=club.slug,
                max_courts=club.max_courts,
                timezone=club.timezone,
                is_admin_club=club.is_admin_club,
                created_at=club.created_at,
                member_count=member_counts.get(club.id, 0),
                player_count=player_counts.get(club.id, 0),
                session_count=session_counts.get(club.id, 0),
                owners=owners_by_club.get(club.id, []),
            )
            for club in page_clubs
        ],
        total=total,
        page=effective_page,
        page_size=bounded_size,
        total_pages=total_pages,
        has_next=effective_page < total_pages,
        has_previous=effective_page > 1,
    )

