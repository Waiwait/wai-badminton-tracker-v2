from django.shortcuts import get_object_or_404
from ninja.errors import HttpError

from .models import Account, Club, ClubMembership


def get_club_membership(account: Account, club: Club) -> ClubMembership | None:
    return ClubMembership.objects.filter(club=club, account=account).first()


def require_club_admin(account: Account, slug: str) -> tuple[Club, ClubMembership]:
    club = get_object_or_404(Club, slug=slug)
    membership = get_club_membership(account, club)
    if membership is None or not membership.is_club_admin:
        raise HttpError(403, "Club admin permissions required.")
    return club, membership
