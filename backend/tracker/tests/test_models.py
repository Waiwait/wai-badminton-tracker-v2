from decimal import Decimal

import pytest
from django.db import IntegrityError, transaction

from accounts.models import Account, Club
from tracker.models import Court, Match, Player, Session, UpcomingMatch


@pytest.mark.django_db
def test_one_account_can_link_to_players_in_multiple_clubs_but_once_per_club():
    account = Account.objects.create_user(email="alice@example.com", password="StrongPassword123!")
    club_a = Club.objects.create(name="Club A", slug="club-a")
    club_b = Club.objects.create(name="Club B", slug="club-b")

    p_a = Player.objects.create(club=club_a, account=account, name="Alice", verified=True)
    p_b = Player.objects.create(club=club_b, account=account, name="Alice", verified=True)
    assert p_a.club_id != p_b.club_id

    # Multiple unlinked players in the same club are allowed
    Player.objects.create(club=club_a, name="Guest 1")
    Player.objects.create(club=club_a, name="Guest 2")

    # Linking the same account twice in the same club violates constraint
    with pytest.raises(IntegrityError), transaction.atomic():
        Player.objects.create(club=club_a, account=account, name="Alice Duplicate")


@pytest.mark.django_db
def test_active_session_scoping_is_per_club():
    club_a = Club.objects.create(name="Club A", slug="club-a")
    club_b = Club.objects.create(name="Club B", slug="club-b")

    s_a1 = Session.objects.create(club=club_a, venue="Hall A", active=True)
    s_b1 = Session.objects.create(club=club_b, venue="Hall B", active=True)

    # New active session in Club A deactivates s_a1 (setting ended_at) but leaves Club B's s_b1 active
    s_a2 = Session.objects.create(club=club_a, venue="Hall A2", active=True)

    s_a1.refresh_from_db()
    s_b1.refresh_from_db()
    assert s_a1.active is False
    assert s_a1.ended_at is not None
    assert s_a2.active is True
    assert s_a2.ended_at is None
    assert s_b1.active is True
    assert s_b1.ended_at is None

    # Creating a scheduled upcoming session (active=False) does not deactivate s_a2
    scheduled = Session.objects.create(club=club_a, venue="Friday Hall", active=False)
    s_a2.refresh_from_db()
    assert s_a2.active is True
    assert scheduled.active is False
    assert scheduled.ended_at is None

    # Ending s_a2 sets ended_at; reopening clears ended_at
    s_a2.active = False
    s_a2.save()
    s_a2.refresh_from_db()
    assert s_a2.ended_at is not None

    s_a2.active = True
    s_a2.save()
    s_a2.refresh_from_db()
    assert s_a2.ended_at is None


@pytest.mark.django_db
def test_court_allows_only_one_active_match_at_a_time():
    club = Club.objects.create(name="Club A", slug="club-a")
    session = Session.objects.create(club=club)
    court = Court.objects.create(session=session, number=1)

    m1 = Match.objects.create(court=court, finished=False)
    assert m1.finished_at is None

    # Second concurrent active match on the same court is blocked at DB level
    with pytest.raises(IntegrityError), transaction.atomic():
        Match.objects.create(court=court, finished=False)

    # Finishing m1 sets finished_at and allows a new active match on that court
    m1.finished = True
    m1.save()
    assert m1.finished_at is not None

    m2 = Match.objects.create(court=court, finished=False)
    assert m2.id != m1.id


@pytest.mark.django_db
def test_upcoming_match_supports_high_scores_and_json_teams():
    club = Club.objects.create(name="Club A", slug="club-a")
    session = Session.objects.create(club=club)

    upcoming = UpcomingMatch.objects.create(
        session=session,
        value=Decimal("250.125"),
        team1_player_ids=[1, 2],
        team2_player_ids=[3, 4],
        queue_number=0,
    )
    upcoming.refresh_from_db()
    assert upcoming.value == Decimal("250.125")
    assert upcoming.team1_player_ids == [1, 2]
    assert upcoming.team2_player_ids == [3, 4]
