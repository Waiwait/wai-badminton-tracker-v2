from uuid import UUID

from django.shortcuts import get_object_or_404
from ninja.errors import HttpError

from tracker.models import Session

from .models import Account, Club, ClubMembership


def get_club_membership(account: Account, club: Club) -> ClubMembership | None:
    return ClubMembership.objects.filter(club=club, account=account).first()


def is_club_admin(user, club: Club) -> bool:
    if not getattr(user, "is_authenticated", False):
        return False
    membership = get_club_membership(user, club)
    return membership is not None and membership.is_club_admin


def is_club_member(user, club: Club) -> bool:
    if not getattr(user, "is_authenticated", False):
        return False
    membership = get_club_membership(user, club)
    return membership is not None and membership.status == ClubMembership.Status.APPROVED


def can_create_club(user) -> bool:
    if not getattr(user, "is_authenticated", False):
        return False
    return bool(user.is_superuser or user.can_create_clubs)


def require_club_creator(account: Account) -> Account:
    if not can_create_club(account):
        raise HttpError(
            403,
            "Club creator permissions required. Ask a superadmin to grant you access.",
        )
    return account


def require_superadmin(account: Account) -> Account:
    if not getattr(account, "is_authenticated", False) or not account.is_superuser:
        raise HttpError(403, "Superadmin permissions required.")
    return account


def require_club_admin(account: Account, slug: str) -> tuple[Club, ClubMembership]:
    club = get_object_or_404(Club, slug=slug)
    membership = get_club_membership(account, club)
    if membership is None or not membership.is_club_admin:
        raise HttpError(403, "Club admin permissions required.")
    return club, membership


def require_club_member(account: Account, slug: str) -> tuple[Club, ClubMembership]:
    club = get_object_or_404(Club, slug=slug)
    membership = get_club_membership(account, club)
    if membership is None or membership.status != ClubMembership.Status.APPROVED:
        raise HttpError(403, "Approved club membership required.")
    return club, membership


def require_session_admin(account: Account, session_uuid: UUID) -> tuple[Session, ClubMembership]:
    session = get_object_or_404(Session.objects.select_related("club"), uuid=session_uuid)
    membership = get_club_membership(account, session.club)
    if membership is None or not membership.is_club_admin:
        raise HttpError(403, "Club admin permissions required.")
    return session, membership


def require_session_member(account: Account, session_uuid: UUID) -> tuple[Session, ClubMembership]:
    session = get_object_or_404(Session.objects.select_related("club"), uuid=session_uuid)
    membership = get_club_membership(account, session.club)
    if membership is None or membership.status != ClubMembership.Status.APPROVED:
        raise HttpError(403, "Approved club membership required.")
    return session, membership
