import json
from datetime import date

import pytest

from accounts.models import Account, Club, ClubMembership
from tracker.models import Player, PlayerSession, Session


def post_json(client, url: str, data: dict | None = None):
    return client.post(
        url,
        data=json.dumps(data) if data is not None else "",
        content_type="application/json",
    )


def patch_json(client, url: str, data: dict):
    return client.patch(url, data=json.dumps(data), content_type="application/json")


def _setup_club_with_owner(slug: str = "smash", email: str = "owner@smash.com"):
    owner = Account.objects.create_user(email=email, password="StrongPassword123!")
    club = Club.objects.create(name=slug.title(), slug=slug, max_courts=3)
    ClubMembership.objects.create(
        club=club,
        account=owner,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )
    return club, owner


@pytest.mark.django_db
def test_club_settings_roster_and_tenant_isolation(client):
    club_a, owner_a = _setup_club_with_owner("club-a", "a@test.com")
    club_b, owner_b = _setup_club_with_owner("club-b", "b@test.com")

    client.force_login(owner_a)

    # Update club settings & weights
    resp = patch_json(
        client,
        "/api/tracker/clubs/club-a/settings",
        {"max_courts": 6, "games_played_weight": 30},
    )
    assert resp.status_code == 200
    assert resp.json()["max_courts"] == 6
    assert resp.json()["games_played_weight"] == 30

    # Create players & enforce unique name per club
    p1 = post_json(
        client,
        "/api/tracker/clubs/club-a/players",
        {"name": "Alice", "gender": "F", "mu": "28.50"},
    )
    assert p1.status_code == 201
    p1_id = p1.json()["id"]

    dup = post_json(client, "/api/tracker/clubs/club-a/players", {"name": "Alice"})
    assert dup.status_code == 409

    # Search & unlinked filters
    post_json(client, "/api/tracker/clubs/club-a/players", {"name": "Bob", "gender": "M"})
    listed = client.get("/api/tracker/clubs/club-a/players?q=ali&unlinked=true")
    assert listed.status_code == 200
    assert [p["name"] for p in listed.json()] == ["Alice"]

    # Update player rating
    upd = patch_json(client, f"/api/tracker/clubs/club-a/players/{p1_id}", {"mu": "31.00"})
    assert upd.status_code == 200
    assert upd.json()["mu"] == "31.00"

    # Club B admin cannot view or mutate Club A settings or players
    client.force_login(owner_b)
    assert client.get("/api/tracker/clubs/club-a/settings").status_code == 403
    assert client.get("/api/tracker/clubs/club-a/players").status_code == 403
    assert (
        patch_json(client, f"/api/tracker/clubs/club-b/players/{p1_id}", {"mu": "10.00"}).status_code
        == 404
    )
    assert club_a.id != club_b.id


@pytest.mark.django_db
def test_full_live_session_lifecycle_matchmaking_scoring_and_idempotency(client):
    club, owner = _setup_club_with_owner()
    players = [
        Player.objects.create(club=club, name=f"Player {i}", gender="M" if i % 2 else "F", mu=25)
        for i in range(1, 7)
    ]

    client.force_login(owner)

    # 1. Create session with 2 initial courts
    s_resp = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {"venue": "Sports Hall", "initial_courts": 2},
    )
    assert s_resp.status_code == 201
    session_uuid = s_resp.json()["uuid"]

    # 2. Add 6 players to session
    add_resp = post_json(
        client,
        f"/api/tracker/sessions/{session_uuid}/players",
        {"player_ids": [p.id for p in players]},
    )
    assert add_resp.status_code == 200
    assert len(add_resp.json()) == 6

    # 3. Verify admin vs anonymous visibility on /state
    admin_state = client.get(f"/api/tracker/sessions/{session_uuid}/state").json()
    assert admin_state["is_admin"] is True
    assert admin_state["waiting_players"][0]["mu"] is not None
    court1_id = admin_state["courts"][0]["id"]
    court2_id = admin_state["courts"][1]["id"]

    client.logout()
    anon_state = client.get(f"/api/tracker/sessions/{session_uuid}/state").json()
    assert anon_state["is_admin"] is False
    assert all(p["mu"] is None for p in anon_state["waiting_players"])

    client.force_login(owner)

    # 4. Generate upcoming match queue 0 and regenerate once
    gen_resp = client.post(f"/api/tracker/sessions/{session_uuid}/queue/0/generate")
    assert gen_resp.status_code == 200
    gen_data = gen_resp.json()
    assert gen_data["generated_count"] == 5
    first_upcoming_id = gen_data["top_match"]["id"]

    regen_resp = client.post(
        f"/api/tracker/sessions/{session_uuid}/queue/{first_upcoming_id}/regenerate"
    )
    assert regen_resp.status_code == 200
    assert regen_resp.json()["remaining_count"] == 4
    second_upcoming = regen_resp.json()["top_match"]
    assert second_upcoming["id"] != first_upcoming_id

    # 5. Start top queue-0 match on court 1 (defaulting to highest-value queue 0)
    start_resp = post_json(
        client,
        f"/api/tracker/sessions/{session_uuid}/courts/{court1_id}/start-match",
        {},
    )
    assert start_resp.status_code == 201
    match_id = start_resp.json()["match_id"]

    # Double-starting on court 1 is rejected; disabling active court 1 is rejected
    assert (
        post_json(
            client,
            f"/api/tracker/sessions/{session_uuid}/courts/{court1_id}/start-match",
            {},
        ).status_code
        == 409
    )
    assert (
        client.post(f"/api/tracker/sessions/{session_uuid}/courts/{court1_id}/disable").status_code
        == 409
    )

    # Idle court 2 can be disabled and reactivated via add_court
    dis = client.post(f"/api/tracker/sessions/{session_uuid}/courts/{court2_id}/disable")
    assert dis.status_code == 200
    assert dis.json()["active"] is False

    react = client.post(f"/api/tracker/sessions/{session_uuid}/courts")
    assert react.status_code == 201
    assert react.json()["id"] == court2_id
    assert react.json()["active"] is True

    # 6. Switch an active player with a waiting player
    state = client.get(f"/api/tracker/sessions/{session_uuid}/state").json()
    active_match = state["courts"][0]["match"]
    player_out_id = active_match["team1"][0]["id"]
    waiting_ids = [p["player_id"] for p in state["waiting_players"]]
    assert len(waiting_ids) == 2
    player_in_id = waiting_ids[0]

    swap_resp = post_json(
        client,
        f"/api/tracker/sessions/{session_uuid}/switch-players",
        {"player_out_id": player_out_id, "player_in_id": player_in_id},
    )
    assert swap_resp.status_code == 200
    assert swap_resp.json()["swapped_in"] == "active_match"

    # 7. Finish match (21-15) -> updates ratings, game counts, history, summary
    before_mu = Player.objects.get(id=player_in_id).mu
    finish_resp = post_json(
        client,
        f"/api/tracker/sessions/{session_uuid}/matches/{match_id}/finish",
        {"team1_score": 21, "team2_score": 15},
    )
    assert finish_resp.status_code == 200
    assert finish_resp.json()["winner_team"] == 1
    assert finish_resp.json()["cancelled"] is False

    after_mu = Player.objects.get(id=player_in_id).mu
    assert after_mu > before_mu

    # Double-submitting finish_match returns 409 and does NOT change mu or counts again
    dup_finish = post_json(
        client,
        f"/api/tracker/sessions/{session_uuid}/matches/{match_id}/finish",
        {"team1_score": 21, "team2_score": 15},
    )
    assert dup_finish.status_code == 409
    assert Player.objects.get(id=player_in_id).mu == after_mu

    session = Session.objects.get(uuid=session_uuid)
    played_counts = list(
        PlayerSession.objects.filter(session=session).values_list("games_played", flat=True)
    )
    skipped_counts = list(
        PlayerSession.objects.filter(session=session).values_list("games_skipped", flat=True)
    )
    assert sorted(played_counts) == [0, 0, 1, 1, 1, 1]
    assert sorted(skipped_counts) == [0, 0, 0, 0, 1, 1]

    # Summary leaderboard reflects 2 winners (100%) and 2 losers (0%)
    summary = client.get(f"/api/tracker/sessions/{session_uuid}/summary").json()
    assert len(summary["leaderboard"]) == 4
    assert summary["leaderboard"][0]["win_rate"] == 100.0
    assert summary["leaderboard"][-1]["win_rate"] == 0.0


@pytest.mark.django_db
def test_cancelled_match_does_not_update_ratings_or_counts(client):
    club, owner = _setup_club_with_owner()
    players = [Player.objects.create(club=club, name=f"P{i}", mu=25) for i in range(1, 5)]
    client.force_login(owner)

    s_uuid = post_json(
        client, "/api/tracker/clubs/smash/sessions", {"initial_courts": 1}
    ).json()["uuid"]
    post_json(
        client,
        f"/api/tracker/sessions/{s_uuid}/players",
        {"player_ids": [p.id for p in players]},
    )
    client.post(f"/api/tracker/sessions/{s_uuid}/queue/0/generate")
    court_id = client.get(f"/api/tracker/sessions/{s_uuid}/state").json()["courts"][0]["id"]
    match_id = post_json(
        client, f"/api/tracker/sessions/{s_uuid}/courts/{court_id}/start-match", {}
    ).json()["match_id"]

    res = post_json(
        client,
        f"/api/tracker/sessions/{s_uuid}/matches/{match_id}/finish",
        {"team1_score": 4, "team2_score": 2},
    )
    assert res.status_code == 200
    assert res.json()["cancelled"] is True
    assert res.json()["winner_team"] is None

    # Ratings and games_played unchanged; leaderboard empty
    assert all(p.mu == 25 for p in Player.objects.filter(club=club))
    assert all(ps.games_played == 0 for ps in PlayerSession.objects.filter(session__uuid=s_uuid))
    assert client.get(f"/api/tracker/sessions/{s_uuid}/summary").json()["leaderboard"] == []


@pytest.mark.django_db
def test_pairs_prevent_duplicate_pairing_and_support_gender_pairs(client):
    club, owner = _setup_club_with_owner()
    players = [
        Player.objects.create(club=club, name=f"P{i}", gender="F" if i == 1 else "M")
        for i in range(1, 5)
    ]
    client.force_login(owner)

    s_uuid = post_json(client, "/api/tracker/clubs/smash/sessions", {}).json()["uuid"]
    added = post_json(
        client,
        f"/api/tracker/sessions/{s_uuid}/players",
        {"player_ids": [p.id for p in players]},
    ).json()
    ps_ids = [row["player_session_id"] for row in added]

    # Pair P1 & P2
    p_resp = post_json(
        client,
        f"/api/tracker/sessions/{s_uuid}/pairs",
        {"player1_session_id": ps_ids[0], "player2_session_id": ps_ids[1]},
    )
    assert p_resp.status_code == 201
    pair_id = p_resp.json()["id"]

    # Attempting to re-pair P1 or P2 must fail with 409
    dup = post_json(
        client,
        f"/api/tracker/sessions/{s_uuid}/pairs",
        {"player1_session_id": ps_ids[1], "player2_session_id": ps_ids[2]},
    )
    assert dup.status_code == 409

    # Gender pair for P3
    gp_resp = post_json(
        client,
        f"/api/tracker/sessions/{s_uuid}/pairs",
        {"player1_session_id": ps_ids[2], "required_gender": "M"},
    )
    assert gp_resp.status_code == 201
    gpair_id = gp_resp.json()["id"]

    # Delete both
    assert client.delete(f"/api/tracker/sessions/{s_uuid}/pairs/{pair_id}?kind=pair").status_code == 200
    assert (
        client.delete(f"/api/tracker/sessions/{s_uuid}/pairs/{gpair_id}?kind=gender").status_code
        == 200
    )


@pytest.mark.django_db
def test_club_payments_report_toggle_and_isolation(client):
    club_a, owner_a = _setup_club_with_owner("club-a", "a@test.com")
    club_b, owner_b = _setup_club_with_owner("club-b", "b@test.com")

    alice = Player.objects.create(club=club_a, name="Alice")
    bob = Player.objects.create(club=club_a, name="Bob")
    s1 = Session.objects.create(
        club=club_a, date=date(2026, 12, 10), active=True, payments_enabled=True
    )
    ps_alice = PlayerSession.objects.create(session=s1, player=alice, games_played=3, paid=False)
    PlayerSession.objects.create(session=s1, player=bob, games_played=2, paid=True)

    client.force_login(owner_a)

    # Payments endpoints are locked (403) while club.payments_enabled is False
    assert (
        client.get("/api/tracker/clubs/club-a/payments?year=2026&month=12").status_code == 403
    )
    assert (
        client.post(f"/api/tracker/clubs/club-a/payments/{ps_alice.id}/toggle").status_code == 403
    )

    # Enable sign-ups + payments on both clubs
    club_a.session_signups_enabled = True
    club_a.payments_enabled = True
    club_a.save(update_fields=["session_signups_enabled", "payments_enabled"])
    club_b.session_signups_enabled = True
    club_b.payments_enabled = True
    club_b.save(update_fields=["session_signups_enabled", "payments_enabled"])

    report = client.get("/api/tracker/clubs/club-a/payments?year=2026&month=12").json()
    assert len(report["sessions"]) == 1
    assert len(report["players"]) == 2

    unpaid = client.get(
        "/api/tracker/clubs/club-a/payments?year=2026&month=12&unpaid_only=true"
    ).json()
    assert [p["name"] for p in unpaid["players"]] == ["Alice"]

    # Toggle Alice to paid
    toggled = client.post(f"/api/tracker/clubs/club-a/payments/{ps_alice.id}/toggle")
    assert toggled.status_code == 200
    assert toggled.json()["paid"] is True

    # Club B admin cannot toggle Club A's player_session_id
    client.force_login(owner_b)
    assert (
        client.post(f"/api/tracker/clubs/club-b/payments/{ps_alice.id}/toggle").status_code == 404
    )
    assert club_b.id != club_a.id


@pytest.mark.django_db
def test_bulk_import_players_skip_update_validation_and_isolation(client):
    club_a, owner_a = _setup_club_with_owner("club-a", "a@test.com")
    _, owner_b = _setup_club_with_owner("club-b", "b@test.com")

    member = Account.objects.create_user(email="alice@test.com", password="StrongPassword123!")
    existing_alice = Player.objects.create(
        club=club_a,
        name="Alice",
        gender="F",
        mu="25.00",
        sigma="4.00",
        account=member,
        verified=True,
    )

    client.force_login(owner_a)

    # Empty list rejected
    empty_resp = post_json(
        client,
        "/api/tracker/clubs/club-a/players/import",
        {"players": [], "on_duplicate": "skip"},
    )
    assert empty_resp.status_code == 400

    # Default skip mode: creates new players, skips existing & duplicate-in-batch, reports invalid rows
    resp = post_json(
        client,
        "/api/tracker/clubs/club-a/players/import",
        {
            "on_duplicate": "skip",
            "players": [
                {"name": "Alice", "gender": "F", "mu": "31.50", "sigma": "3.00"},
                {"name": "  Bob  ", "gender": "male", "mu": 27.25, "sigma": "3.50"},
                {"name": "Bob", "gender": "M", "mu": "20.00", "sigma": "4.00"},
                {"name": "Cara", "gender": "Female"},
                {"name": "   ", "gender": "M", "mu": "25.00"},
                {"name": "BadGender", "gender": "X"},
                {"name": "BadSigma", "gender": "M", "sigma": "0"},
                {"name": "BadMu", "gender": "M", "mu": "not-a-number"},
            ],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["created"] == 2
    assert body["updated"] == 0
    assert body["skipped"] == 2
    assert len(body["errors"]) == 4

    existing_alice.refresh_from_db()
    assert str(existing_alice.mu) == "25.00"
    bob = Player.objects.get(club=club_a, name="Bob")
    assert bob.gender == "M"
    assert str(bob.mu) == "27.25"
    assert str(bob.sigma) == "3.50"
    cara = Player.objects.get(club=club_a, name="Cara")
    assert cara.gender == "F"
    assert str(cara.mu) == "25.00"
    assert str(cara.sigma) == "4.00"

    # Update mode: overwrites ratings/gender for existing players while preserving linked account
    upd_resp = post_json(
        client,
        "/api/tracker/clubs/club-a/players/import",
        {
            "on_duplicate": "update",
            "players": [
                {"name": "Alice", "gender": "F", "mu": "32.10", "sigma": "2.75"},
                {"name": "Dan", "gender": "M", "mu": "29.00", "sigma": "3.80"},
            ],
        },
    )
    assert upd_resp.status_code == 200
    upd_body = upd_resp.json()
    assert upd_body["created"] == 1
    assert upd_body["updated"] == 1
    assert upd_body["skipped"] == 0
    assert upd_body["errors"] == []

    existing_alice.refresh_from_db()
    assert str(existing_alice.mu) == "32.10"
    assert str(existing_alice.sigma) == "2.75"
    assert existing_alice.account_id == member.id
    assert existing_alice.verified is True

    # Tenant isolation: Club B admin cannot import into Club A
    client.force_login(owner_b)
    forbidden = post_json(
        client,
        "/api/tracker/clubs/club-a/players/import",
        {"players": [{"name": "Eve", "gender": "F"}]},
    )
    assert forbidden.status_code == 403


@pytest.mark.django_db
def test_delete_session_cascades_and_enforces_permissions(client):
    from tracker.models import Court, Match, UpcomingMatch

    club_a, owner_a = _setup_club_with_owner("club-a", "a@test.com")
    club_a.session_signups_enabled = True
    club_a.save(update_fields=["session_signups_enabled"])
    _, owner_b = _setup_club_with_owner("club-b", "b@test.com")

    member_a = Account.objects.create_user(email="member@test.com", password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club_a,
        account=member_a,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )

    players = [Player.objects.create(club=club_a, name=f"P{i}", mu=25) for i in range(1, 5)]

    client.force_login(owner_a)

    # Create a past session and an active session with players, courts, matches, and queue
    past_uuid = post_json(
        client,
        "/api/tracker/clubs/club-a/sessions",
        {"venue": "Old Gym", "session_date": "2026-12-10", "active": False},
    ).json()["uuid"]

    active_uuid = post_json(
        client,
        "/api/tracker/clubs/club-a/sessions",
        {"venue": "Main Hall", "session_date": "2026-12-20", "active": True, "initial_courts": 1},
    ).json()["uuid"]

    post_json(
        client,
        f"/api/tracker/sessions/{active_uuid}/players",
        {"player_ids": [p.id for p in players]},
    )
    # Non-payment session auto-marks added players as paid=True
    assert PlayerSession.objects.filter(session__uuid=active_uuid, paid=True).count() == 4

    client.post(f"/api/tracker/sessions/{active_uuid}/queue/0/generate")
    court_id = client.get(f"/api/tracker/sessions/{active_uuid}/state").json()["courts"][0]["id"]
    match_id = post_json(
        client,
        f"/api/tracker/sessions/{active_uuid}/courts/{court_id}/start-match",
        {},
    ).json()["match_id"]
    post_json(
        client,
        f"/api/tracker/sessions/{active_uuid}/matches/{match_id}/finish",
        {"team1_score": 21, "team2_score": 18},
    )

    # Session list includes accurate player_count and match_count in paginated items
    listed = client.get("/api/tracker/clubs/club-a/sessions").json()["items"]
    by_uuid = {row["uuid"]: row for row in listed}
    assert by_uuid[active_uuid]["player_count"] == 4
    assert by_uuid[active_uuid]["match_count"] == 1
    assert by_uuid[past_uuid]["player_count"] == 0
    assert by_uuid[past_uuid]["match_count"] == 0

    # Regular club member cannot delete sessions
    client.force_login(member_a)
    assert client.delete(f"/api/tracker/clubs/club-a/sessions/{active_uuid}").status_code == 403

    # Other club admin cannot delete Club A's session (403 on club-a slug, 404 on club-b slug)
    client.force_login(owner_b)
    assert client.delete(f"/api/tracker/clubs/club-a/sessions/{active_uuid}").status_code == 403
    assert client.delete(f"/api/tracker/clubs/club-b/sessions/{active_uuid}").status_code == 404

    # Owner deletes active session -> cascades child rows but preserves club players
    client.force_login(owner_a)
    del_active = client.delete(f"/api/tracker/clubs/club-a/sessions/{active_uuid}")
    assert del_active.status_code == 200
    assert del_active.json() == {"status": "ok"}

    assert not Session.objects.filter(uuid=active_uuid).exists()
    assert not Court.objects.filter(session__uuid=active_uuid).exists()
    assert not PlayerSession.objects.filter(session__uuid=active_uuid).exists()
    assert not Match.objects.filter(id=match_id).exists()
    assert not UpcomingMatch.objects.filter(session__uuid=active_uuid).exists()
    assert Player.objects.filter(club=club_a).count() == 4

    # Deleting an already-deleted session returns 404
    assert client.delete(f"/api/tracker/clubs/club-a/sessions/{active_uuid}").status_code == 404

    # Owner deletes past session too
    del_past = client.delete(f"/api/tracker/clubs/club-a/sessions/{past_uuid}")
    assert del_past.status_code == 200
    assert Session.objects.filter(club=club_a).count() == 0


@pytest.mark.django_db
def test_club_venues_settings_and_save_venue_on_session_mutations(client):
    club, owner = _setup_club_with_owner("london-smash", "owner@smash.com")
    client.force_login(owner)

    # New club defaults to ["Main Hall"]
    initial = client.get("/api/tracker/clubs/london-smash/settings")
    assert initial.status_code == 200
    assert initial.json()["venues"] == ["Main Hall"]

    # Update venues trims, strips blanks, and deduplicates case-insensitively while preserving order
    updated = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {
            "venues": [
                "  Westway Sports Centre  ",
                "main hall",
                "WESTWAY SPORTS CENTRE",
                "   ",
                "Somers Town Hall",
            ]
        },
    )
    assert updated.status_code == 200
    assert updated.json()["venues"] == [
        "Westway Sports Centre",
        "main hall",
        "Somers Town Hall",
    ]

    # Over-length location rejected with 400
    too_long = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {"venues": ["X" * 101]},
    )
    assert too_long.status_code == 400

    # Creating a session with save_venue=False does not add to club.venues
    s1 = post_json(
        client,
        "/api/tracker/clubs/london-smash/sessions",
        {"venue": "One-Off Gym", "save_venue": False},
    )
    assert s1.status_code == 201
    club.refresh_from_db()
    assert "One-Off Gym" not in club.venues

    # Creating a session with save_venue=True appends the new venue
    s2 = post_json(
        client,
        "/api/tracker/clubs/london-smash/sessions",
        {"venue": "  Swiss Cottage Leisure Centre  ", "save_venue": True},
    )
    assert s2.status_code == 201
    assert s2.json()["venue"] == "Swiss Cottage Leisure Centre"
    club.refresh_from_db()
    assert club.venues[-1] == "Swiss Cottage Leisure Centre"

    # Case-insensitive duplicate is NOT appended twice
    s3 = post_json(
        client,
        "/api/tracker/clubs/london-smash/sessions",
        {"venue": "swiss cottage leisure centre", "save_venue": True},
    )
    assert s3.status_code == 201
    club.refresh_from_db()
    assert len(club.venues) == 4

    # Updating a session with save_venue=True also appends a brand-new venue
    s3_uuid = s3.json()["uuid"]
    upd_s = patch_json(
        client,
        f"/api/tracker/clubs/london-smash/sessions/{s3_uuid}",
        {"venue": "Sobell Leisure Centre", "save_venue": True},
    )
    assert upd_s.status_code == 200
    assert upd_s.json()["venue"] == "Sobell Leisure Centre"
    club.refresh_from_db()
    assert club.venues[-1] == "Sobell Leisure Centre"


@pytest.mark.django_db
def test_session_upcoming_past_filtering_and_member_visibility(client):
    from datetime import timedelta

    from tracker.services import get_club_today

    club, owner = _setup_club_with_owner("smash", "owner@smash.com")
    _, other_owner = _setup_club_with_owner("other", "other@other.com")

    approved_member = Account.objects.create_user(
        email="member@smash.com", password="StrongPassword123!"
    )
    ClubMembership.objects.create(
        club=club,
        account=approved_member,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    pending_member = Account.objects.create_user(
        email="pending@smash.com", password="StrongPassword123!"
    )
    ClubMembership.objects.create(
        club=club,
        account=pending_member,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.PENDING,
    )

    today = get_club_today(club)
    client.force_login(owner)

    # Scheduling an inactive/upcoming session is blocked until session_signups_enabled is True
    blocked_schedule = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "Blocked Hall",
            "session_date": (today + timedelta(days=2)).isoformat(),
            "active": False,
        },
    )
    assert blocked_schedule.status_code == 400

    club.session_signups_enabled = True
    club.save(update_fields=["session_signups_enabled"])

    # Past session from yesterday
    yesterday_resp = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "Yesterday Hall",
            "session_date": (today - timedelta(days=1)).isoformat(),
            "active": False,
        },
    )
    assert yesterday_resp.status_code == 201
    assert yesterday_resp.json()["status"] == "past"

    # Session from today that started and then ended -> past
    ended_today_resp = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "Morning Ended",
            "session_date": today.isoformat(),
            "active": True,
        },
    )
    assert ended_today_resp.status_code == 201
    ended_today_uuid = ended_today_resp.json()["uuid"]
    end_patch = patch_json(
        client,
        f"/api/tracker/clubs/smash/sessions/{ended_today_uuid}",
        {"active": False},
    )
    assert end_patch.status_code == 200
    assert end_patch.json()["status"] == "past"

    # Current live session
    live_resp = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "Live Hall",
            "session_date": today.isoformat(),
            "active": True,
            "initial_courts": 2,
        },
    )
    assert live_resp.status_code == 201
    assert live_resp.json()["status"] == "live"

    # Two future scheduled sessions (create further one first to verify ordering)
    next_friday_resp = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "Next Friday Hall",
            "session_date": (today + timedelta(days=9)).isoformat(),
            "start_time": "19:30:00",
            "active": False,
            "max_players": 16,
            "initial_courts": 3,
        },
    )
    assert next_friday_resp.status_code == 201
    assert next_friday_resp.json()["status"] == "upcoming"
    assert next_friday_resp.json()["start_time"] == "19:30:00"
    assert next_friday_resp.json()["max_players"] == 16

    this_friday_resp = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "This Friday Hall",
            "session_date": (today + timedelta(days=2)).isoformat(),
            "start_time": "19:00:00",
            "active": False,
            "initial_courts": 2,
        },
    )
    assert this_friday_resp.status_code == 201
    assert this_friday_resp.json()["status"] == "upcoming"

    # Approved regular member can list sessions and filter upcoming vs past
    client.force_login(approved_member)
    upcoming = client.get("/api/tracker/clubs/smash/sessions?scope=upcoming")
    assert upcoming.status_code == 200
    assert [s["venue"] for s in upcoming.json()["items"]] == [
        "Live Hall",
        "This Friday Hall",
        "Next Friday Hall",
    ]
    assert [s["status"] for s in upcoming.json()["items"]] == ["live", "upcoming", "upcoming"]

    past = client.get("/api/tracker/clubs/smash/sessions?scope=past")
    assert past.status_code == 200
    assert [s["venue"] for s in past.json()["items"]] == ["Morning Ended", "Yesterday Hall"]
    assert [s["status"] for s in past.json()["items"]] == ["past", "past"]

    all_sessions = client.get("/api/tracker/clubs/smash/sessions?scope=all")
    assert all_sessions.status_code == 200
    assert len(all_sessions.json()["items"]) == 5

    # Regular member cannot create or edit sessions
    assert (
        post_json(client, "/api/tracker/clubs/smash/sessions", {"venue": "Hacked"}).status_code
        == 403
    )

    # Pending member and other-club member cannot list sessions
    client.force_login(pending_member)
    assert client.get("/api/tracker/clubs/smash/sessions?scope=upcoming").status_code == 403

    client.force_login(other_owner)
    assert client.get("/api/tracker/clubs/smash/sessions?scope=upcoming").status_code == 403


@pytest.mark.django_db
def test_member_session_signup_puts_player_on_roster_capacity_and_cancel(client):
    from datetime import timedelta

    from tracker.services import get_club_today

    club, owner = _setup_club_with_owner("smash", "owner@smash.com")
    club.session_signups_enabled = True
    club.save(update_fields=["session_signups_enabled"])
    today = get_club_today(club)

    alice_account = Account.objects.create_user(
        email="alice@smash.com", password="StrongPassword123!"
    )
    bob_account = Account.objects.create_user(email="bob@smash.com", password="StrongPassword123!")
    cara_account = Account.objects.create_user(
        email="cara@smash.com", password="StrongPassword123!"
    )
    unlinked_account = Account.objects.create_user(
        email="unlinked@smash.com", password="StrongPassword123!"
    )
    for acc in (alice_account, bob_account, cara_account, unlinked_account):
        ClubMembership.objects.create(
            club=club,
            account=acc,
            role=ClubMembership.Role.MEMBER,
            status=ClubMembership.Status.APPROVED,
        )

    alice = Player.objects.create(
        club=club, account=alice_account, verified=True, name="Alice", gender="F"
    )
    bob = Player.objects.create(
        club=club, account=bob_account, verified=True, name="Bob", gender="M"
    )
    Player.objects.create(club=club, account=cara_account, verified=True, name="Cara", gender="F")

    # Owner schedules Friday session with capacity 2
    client.force_login(owner)
    create_resp = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "Friday Court",
            "session_date": (today + timedelta(days=2)).isoformat(),
            "start_time": "19:00:00",
            "active": False,
            "signup_open": True,
            "max_players": 2,
            "initial_courts": 1,
        },
    )
    assert create_resp.status_code == 201
    session_uuid = create_resp.json()["uuid"]

    # Unlinked approved member gets a clear 400 error
    client.force_login(unlinked_account)
    unlinked_resp = client.post(f"/api/tracker/sessions/{session_uuid}/signup")
    assert unlinked_resp.status_code == 400

    # Alice signs up -> placed on session roster (PlayerSession) starting PAUSED until check-in
    client.force_login(alice_account)
    signup_alice = client.post(f"/api/tracker/sessions/{session_uuid}/signup")
    assert signup_alice.status_code == 201
    body = signup_alice.json()
    assert body["is_signed_up"] is True
    assert body["player_count"] == 1
    assert [p["name"] for p in body["signed_up_players"]] == ["Alice"]

    alice_ps = PlayerSession.objects.get(session__uuid=session_uuid, player=alice)
    assert alice_ps.pause is True
    assert alice_ps.paid is True  # Non-payment session auto-marks paid=True

    # Live session state places signed-up player in paused_players (not waiting_players)
    state_alice = client.get(f"/api/tracker/sessions/{session_uuid}/state").json()
    assert state_alice["is_club_member"] is True
    assert state_alice["has_linked_player"] is True
    assert state_alice["session"]["is_signed_up"] is True
    assert state_alice["waiting_players"] == []
    assert [p["name"] for p in state_alice["paused_players"]] == ["Alice"]
    assert [p["name"] for p in state_alice["session"]["signed_up_players"]] == ["Alice"]

    # Duplicate signup returns 409
    assert client.post(f"/api/tracker/sessions/{session_uuid}/signup").status_code == 409

    # Bob signs up -> reaches capacity (2/2)
    client.force_login(bob_account)
    assert client.post(f"/api/tracker/sessions/{session_uuid}/signup").status_code == 201

    # Cara hits capacity limit (409)
    client.force_login(cara_account)
    full_resp = client.post(f"/api/tracker/sessions/{session_uuid}/signup")
    assert full_resp.status_code == 409

    # Alice cancels her sign-up -> removed from roster, freeing a spot for Cara
    client.force_login(alice_account)
    cancel_resp = client.delete(f"/api/tracker/sessions/{session_uuid}/signup")
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["is_signed_up"] is False
    assert cancel_resp.json()["player_count"] == 1
    assert not PlayerSession.objects.filter(session__uuid=session_uuid, player=alice).exists()

    client.force_login(cara_account)
    assert client.post(f"/api/tracker/sessions/{session_uuid}/signup").status_code == 201

    # Admin closes sign-ups -> members cannot sign up or cancel
    client.force_login(owner)
    closed = patch_json(
        client,
        f"/api/tracker/clubs/smash/sessions/{session_uuid}",
        {"signup_open": False, "clear_max_players": True, "clear_start_time": True},
    )
    assert closed.status_code == 200
    assert closed.json()["signup_open"] is False
    assert closed.json()["max_players"] is None
    assert closed.json()["start_time"] is None

    client.force_login(alice_account)
    assert client.post(f"/api/tracker/sessions/{session_uuid}/signup").status_code == 400
    client.force_login(cara_account)
    assert client.delete(f"/api/tracker/sessions/{session_uuid}/signup").status_code == 400

    # Admin can still remove an unplayed player (Bob), whereas regular member gets 403
    assert client.delete(f"/api/tracker/sessions/{session_uuid}/players/{bob.id}").status_code == 403
    client.force_login(owner)
    assert client.delete(f"/api/tracker/sessions/{session_uuid}/players/{bob.id}").status_code == 200
    assert not PlayerSession.objects.filter(session__uuid=session_uuid, player=bob).exists()

    # Once a player has played a match or is in an active match, neither member nor admin can delete them
    p3 = Player.objects.create(club=club, name="Dan", gender="M")
    p4 = Player.objects.create(club=club, name="Eve", gender="F")
    patch_json(
        client,
        f"/api/tracker/clubs/smash/sessions/{session_uuid}",
        {"active": True, "signup_open": True},
    )
    post_json(
        client,
        f"/api/tracker/sessions/{session_uuid}/players",
        {"player_ids": [alice.id, bob.id, p3.id, p4.id]},
    )
    client.post(f"/api/tracker/sessions/{session_uuid}/queue/0/generate")
    state = client.get(f"/api/tracker/sessions/{session_uuid}/state").json()
    court_id = state["courts"][0]["id"]
    queued_ids = [
        p["id"]
        for p in (
            *state["upcoming_matches"][0]["team1"],
            *state["upcoming_matches"][0]["team2"],
        )
    ]
    # Queued player cannot be removed by admin
    assert (
        client.delete(f"/api/tracker/sessions/{session_uuid}/players/{queued_ids[0]}").status_code
        == 409
    )

    # Start match -> active match player cannot be removed
    post_json(client, f"/api/tracker/sessions/{session_uuid}/courts/{court_id}/start-match", {})
    assert (
        client.delete(f"/api/tracker/sessions/{session_uuid}/players/{queued_ids[0]}").status_code
        == 409
    )

    # End session -> past session rejects new sign-ups
    patch_json(client, f"/api/tracker/clubs/smash/sessions/{session_uuid}", {"active": False})
    p5_acc = Account.objects.create_user(email="late@smash.com", password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club,
        account=p5_acc,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    Player.objects.create(club=club, account=p5_acc, verified=True, name="Late", gender="M")
    client.force_login(p5_acc)
    assert client.post(f"/api/tracker/sessions/{session_uuid}/signup").status_code == 400


@pytest.mark.django_db
def test_reset_club_sigma_and_tenant_isolation(client):
    club_a, owner_a = _setup_club_with_owner("club-a", "a@test.com")
    club_b, owner_b = _setup_club_with_owner("club-b", "b@test.com")

    alice = Player.objects.create(club=club_a, name="Alice", gender="F", mu="31.50", sigma="2.10")
    bob = Player.objects.create(club=club_a, name="Bob", gender="M", mu="24.00", sigma="4.00")
    cara = Player.objects.create(club=club_a, name="Cara", gender="F", mu="27.25", sigma="1.80")
    dan = Player.objects.create(club=club_b, name="Dan", gender="M", mu="26.00", sigma="2.50")

    client.force_login(owner_a)

    resp = post_json(client, "/api/tracker/clubs/club-a/players/reset-sigma", {})
    assert resp.status_code == 200
    assert resp.json() == {"updated_count": 2, "total_players": 3, "sigma": "4.00"}

    for player, expected_mu in ((alice, "31.50"), (bob, "24.00"), (cara, "27.25")):
        player.refresh_from_db()
        assert str(player.sigma) == "4.00"
        assert str(player.mu) == expected_mu

    # Club B player is untouched
    dan.refresh_from_db()
    assert str(dan.sigma) == "2.50"

    # Repeating reset is idempotent
    second = post_json(client, "/api/tracker/clubs/club-a/players/reset-sigma", {})
    assert second.status_code == 200
    assert second.json() == {"updated_count": 0, "total_players": 3, "sigma": "4.00"}

    # Invalid sigma rejected
    bad = post_json(client, "/api/tracker/clubs/club-a/players/reset-sigma", {"sigma": "0"})
    assert bad.status_code == 400

    # Tenant isolation: Club B admin cannot reset Club A players
    client.force_login(owner_b)
    assert post_json(client, "/api/tracker/clubs/club-a/players/reset-sigma", {}).status_code == 403


@pytest.mark.django_db
def test_preview_and_remove_inactive_players_with_grace_period_and_membership_cleanup(client):
    from datetime import timedelta

    from django.utils import timezone

    from tracker.services import _subtract_months

    club_a, owner_a = _setup_club_with_owner("club-a", "a@test.com")
    club_b, owner_b = _setup_club_with_owner("club-b", "b@test.com")

    today = timezone.localdate()
    cutoff = _subtract_months(today, 6)
    recent_date = today - timedelta(days=20)
    old_date_1 = cutoff - timedelta(days=5)
    old_date_2 = cutoff - timedelta(days=60)
    old_created_dt = timezone.now() - timedelta(days=240)

    # Linked accounts in Club A
    member_1_acc = Account.objects.create_user(email="m1@test.com", password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club_a,
        account=member_1_acc,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    member_2_acc = Account.objects.create_user(email="m2@test.com", password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club_a,
        account=member_2_acc,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    admin_acc = Account.objects.create_user(email="admin@test.com", password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club_a,
        account=admin_acc,
        role=ClubMembership.Role.ADMIN,
        status=ClubMembership.Status.APPROVED,
    )

    # Active & grace-period players (should NOT be flagged inactive)
    active_recent = Player.objects.create(club=club_a, name="Active Recent")
    active_boundary = Player.objects.create(club=club_a, name="Active Boundary")
    new_never_attended = Player.objects.create(club=club_a, name="New Never Attended")

    # Inactive players
    old_unlinked = Player.objects.create(club=club_a, name="Old Unlinked")
    old_member = Player.objects.create(
        club=club_a, name="Old Member", account=member_1_acc, verified=True
    )
    old_never_attended = Player.objects.create(
        club=club_a, name="Old Never Attended", account=member_2_acc, verified=True
    )
    Player.objects.filter(id=old_never_attended.id).update(created_at=old_created_dt)

    old_admin = Player.objects.create(
        club=club_a, name="Old Admin", account=admin_acc, verified=True
    )
    old_owner = Player.objects.create(
        club=club_a, name="Old Owner", account=owner_a, verified=True
    )

    # Sessions & attendance
    s_recent = Session.objects.create(club=club_a, date=recent_date, active=False)
    s_boundary = Session.objects.create(club=club_a, date=cutoff, active=False)
    s_old_1 = Session.objects.create(club=club_a, date=old_date_1, active=False)
    s_old_2 = Session.objects.create(club=club_a, date=old_date_2, active=False)

    PlayerSession.objects.create(session=s_recent, player=active_recent, games_played=2)
    PlayerSession.objects.create(session=s_boundary, player=active_boundary, games_played=1)
    PlayerSession.objects.create(session=s_old_1, player=old_unlinked, games_played=3)
    PlayerSession.objects.create(session=s_old_1, player=old_member, games_played=2)
    PlayerSession.objects.create(session=s_old_2, player=old_admin, games_played=1)
    PlayerSession.objects.create(session=s_old_2, player=old_owner, games_played=1)

    # Inactive player in Club B to verify tenant isolation
    club_b_old = Player.objects.create(club=club_b, name="Club B Old")
    Player.objects.filter(id=club_b_old.id).update(created_at=old_created_dt)

    client.force_login(owner_a)

    # 1. Preview inactive players
    preview_resp = client.get("/api/tracker/clubs/club-a/players/inactive?months=6")
    assert preview_resp.status_code == 200
    preview = preview_resp.json()
    assert preview["months"] == 6
    assert preview["cutoff_date"] == cutoff.isoformat()

    by_name = {row["name"]: row for row in preview["players"]}
    assert set(by_name.keys()) == {
        "Old Unlinked",
        "Old Member",
        "Old Never Attended",
        "Old Admin",
        "Old Owner",
    }
    assert by_name["Old Unlinked"]["last_attended"] == old_date_1.isoformat()
    assert by_name["Old Unlinked"]["will_remove_membership"] is False

    assert by_name["Old Member"]["last_attended"] == old_date_1.isoformat()
    assert by_name["Old Member"]["linked_account_email"] == "m1@test.com"
    assert by_name["Old Member"]["membership_role"] == "member"
    assert by_name["Old Member"]["will_remove_membership"] is True

    assert by_name["Old Never Attended"]["last_attended"] is None
    assert by_name["Old Never Attended"]["will_remove_membership"] is True

    assert by_name["Old Admin"]["membership_role"] == "admin"
    assert by_name["Old Admin"]["will_remove_membership"] is False

    assert by_name["Old Owner"]["membership_role"] == "owner"
    assert by_name["Old Owner"]["will_remove_membership"] is False

    # 2. Remove selected subset (also pass an active player id to confirm it is ignored)
    rm_subset = post_json(
        client,
        "/api/tracker/clubs/club-a/players/remove-inactive",
        {
            "months": 6,
            "player_ids": [
                old_member.id,
                old_never_attended.id,
                old_admin.id,
                active_recent.id,
            ],
        },
    )
    assert rm_subset.status_code == 200
    subset_body = rm_subset.json()
    assert subset_body["removed_players"] == 3
    assert subset_body["removed_memberships"] == 2
    assert set(subset_body["removed_player_names"]) == {
        "Old Member",
        "Old Never Attended",
        "Old Admin",
    }

    # Active & unselected players still exist
    assert Player.objects.filter(id=active_recent.id).exists()
    assert Player.objects.filter(id=active_boundary.id).exists()
    assert Player.objects.filter(id=new_never_attended.id).exists()
    assert Player.objects.filter(id=old_unlinked.id).exists()
    assert Player.objects.filter(id=old_owner.id).exists()

    # Member memberships deleted; admin membership kept
    assert not ClubMembership.objects.filter(club=club_a, account=member_1_acc).exists()
    assert not ClubMembership.objects.filter(club=club_a, account=member_2_acc).exists()
    assert ClubMembership.objects.filter(club=club_a, account=admin_acc).exists()

    # 3. Remove all remaining inactive players (omitting player_ids)
    rm_all = post_json(client, "/api/tracker/clubs/club-a/players/remove-inactive", {"months": 6})
    assert rm_all.status_code == 200
    all_body = rm_all.json()
    assert all_body["removed_players"] == 2
    assert all_body["removed_memberships"] == 0
    assert set(all_body["removed_player_names"]) == {"Old Unlinked", "Old Owner"}

    # Owner membership is preserved and Club B player is untouched
    assert ClubMembership.objects.filter(club=club_a, account=owner_a).exists()
    assert Player.objects.filter(id=club_b_old.id).exists()

    # Preview is now empty
    after_preview = client.get("/api/tracker/clubs/club-a/players/inactive?months=6").json()
    assert after_preview["players"] == []

    # Validation checks
    assert client.get("/api/tracker/clubs/club-a/players/inactive?months=0").status_code == 400
    assert (
        post_json(
            client,
            "/api/tracker/clubs/club-a/players/remove-inactive",
            {"months": 6, "player_ids": []},
        ).status_code
        == 400
    )

    # Tenant isolation
    client.force_login(owner_b)
    assert client.get("/api/tracker/clubs/club-a/players/inactive").status_code == 403
    assert (
        post_json(client, "/api/tracker/clubs/club-a/players/remove-inactive", {}).status_code
        == 403
    )


@pytest.mark.django_db
def test_session_pagination_and_past_roster_lazy_loading(client):
    from datetime import timedelta

    from tracker.services import get_club_today

    club, _ = _setup_club_with_owner("paged", "owner@paged.com")
    club.session_signups_enabled = True
    club.save(update_fields=["session_signups_enabled"])
    today = get_club_today(club)

    member = Account.objects.create_user(email="member@paged.com", password=None)
    ClubMembership.objects.create(
        club=club,
        account=member,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    alice = Player.objects.create(club=club, account=member, verified=True, name="Alice", gender="F")
    bob = Player.objects.create(club=club, name="Bob", gender="M")

    # Create 12 upcoming and 12 past sessions
    for i in range(1, 13):
        s_up = Session.objects.create(
            club=club,
            venue=f"Future Hall {i}",
            date=today + timedelta(days=i),
            active=False,
            signup_open=True,
            max_players=18,
        )
        PlayerSession.objects.create(session=s_up, player=alice, pause=True, paid=True)
        PlayerSession.objects.create(session=s_up, player=bob, pause=True, paid=True)

        s_past = Session.objects.create(
            club=club,
            venue=f"Past Hall {i}",
            date=today - timedelta(days=i),
            active=False,
            signup_open=False,
        )
        PlayerSession.objects.create(session=s_past, player=alice, games_played=2, paid=True)
        PlayerSession.objects.create(session=s_past, player=bob, games_played=2, paid=True)

    client.force_login(member)

    # Upcoming page 1 & page 2 with page_size=5
    up_p1 = client.get("/api/tracker/clubs/paged/sessions?scope=upcoming&page=1&page_size=5")
    assert up_p1.status_code == 200
    d1 = up_p1.json()
    assert d1["total"] == 12
    assert d1["page"] == 1
    assert d1["page_size"] == 5
    assert d1["total_pages"] == 3
    assert d1["has_previous"] is False
    assert d1["has_next"] is True
    assert len(d1["items"]) == 5
    assert [s["venue"] for s in d1["items"]] == [f"Future Hall {i}" for i in range(1, 6)]
    assert d1["items"][0]["player_count"] == 2
    assert [p["name"] for p in d1["items"][0]["signed_up_players"]] == ["Alice", "Bob"]

    up_p3 = client.get("/api/tracker/clubs/paged/sessions?scope=upcoming&page=3&page_size=5")
    d3 = up_p3.json()
    assert d3["page"] == 3
    assert d3["has_previous"] is True
    assert d3["has_next"] is False
    assert len(d3["items"]) == 2
    assert [s["venue"] for s in d3["items"]] == ["Future Hall 11", "Future Hall 12"]

    # Past sessions omit full signed_up_players array for scalability, but keep count & is_signed_up
    past_p1 = client.get("/api/tracker/clubs/paged/sessions?scope=past&page=1&page_size=10")
    assert past_p1.status_code == 200
    pd1 = past_p1.json()
    assert pd1["total"] == 12
    assert pd1["total_pages"] == 2
    assert pd1["has_next"] is True
    assert len(pd1["items"]) == 10
    first_past = pd1["items"][0]
    assert first_past["venue"] == "Past Hall 1"
    assert first_past["player_count"] == 2
    assert first_past["is_signed_up"] is True
    assert first_past["signed_up_players"] == []

    # On-demand roster endpoint returns full roster for that past session
    roster_resp = client.get(f"/api/tracker/sessions/{first_past['uuid']}/roster")
    assert roster_resp.status_code == 200
    assert [p["name"] for p in roster_resp.json()] == ["Alice", "Bob"]

    # Out-of-bounds page clamps cleanly to last page
    clamped = client.get("/api/tracker/clubs/paged/sessions?scope=past&page=99&page_size=10").json()
    assert clamped["page"] == 2
    assert len(clamped["items"]) == 2


def test_compute_skill_tiers_percentiles_and_ties():
    from decimal import Decimal

    from tracker.services import compute_skill_tiers_from_pairs

    # Empty & single-player clubs
    assert compute_skill_tiers_from_pairs([]) == {}
    assert compute_skill_tiers_from_pairs([(1, Decimal("25.00"))]) == {1: "green"}

    # 20 distinct players: 1 black_diamond (5%), 1 black (10%), 4 red (30%), 6 blue (60%), 8 green
    twenty = [(i, Decimal(f"{50 - i}.00")) for i in range(1, 21)]
    tiers = compute_skill_tiers_from_pairs(twenty)
    assert tiers[1] == "black_diamond"
    assert tiers[2] == "black"
    for pid in range(3, 7):
        assert tiers[pid] == "red"
    for pid in range(7, 13):
        assert tiers[pid] == "blue"
    for pid in range(13, 21):
        assert tiers[pid] == "green"

    # 100 distinct players -> exact counts: 5 / 5 / 20 / 30 / 40
    hundred = [(i, Decimal(f"{200 - i}.00")) for i in range(1, 101)]
    tiers_100 = compute_skill_tiers_from_pairs(hundred)
    counts = {t: sum(1 for v in tiers_100.values() if v == t) for t in set(tiers_100.values())}
    assert counts == {
        "black_diamond": 5,
        "black": 5,
        "red": 20,
        "blue": 30,
        "green": 40,
    }

    # All equal ratings -> everyone is green (no arbitrary tie-breaking into black diamond)
    all_tied = [(i, Decimal("25.00")) for i in range(1, 21)]
    assert set(compute_skill_tiers_from_pairs(all_tied).values()) == {"green"}

    # Top 2 tied out of 20 -> inclusive rank 2/20 = 10% -> both get black
    top_two_tied = [(1, Decimal("40.00")), (2, Decimal("40.00"))] + [
        (i, Decimal(f"{30 - i}.00")) for i in range(3, 21)
    ]
    tied_tiers = compute_skill_tiers_from_pairs(top_two_tied)
    assert tied_tiers[1] == "black"
    assert tied_tiers[2] == "black"


@pytest.mark.django_db
def test_finish_match_tracks_rating_deltas_and_player_profile_api(client):
    from datetime import timedelta
    from decimal import Decimal

    from tracker.models import Court, Match, MatchParticipant, MatchTeam
    from tracker.services import finish_match_service, get_club_today

    club, owner = _setup_club_with_owner("ranked", "owner@ranked.com")
    today = get_club_today(club)

    member_acct = Account.objects.create_user(email="alice@ranked.com", password=None)
    ClubMembership.objects.create(
        club=club,
        account=member_acct,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    unlinked_acct = Account.objects.create_user(email="unlinked@ranked.com", password=None)
    ClubMembership.objects.create(
        club=club,
        account=unlinked_acct,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )

    # Create 20 players with distinct mus so all 5 skill tiers are represented
    players: list[Player] = []
    for idx in range(20):
        p = Player.objects.create(
            club=club,
            name=f"Player {idx + 1:02d}",
            gender="F" if idx % 2 == 0 else "M",
            mu=Decimal(f"{45 - idx}.00"),
            sigma=Decimal("4.00"),
            account=member_acct if idx == 0 else None,
            verified=(idx == 0),
        )
        players.append(p)

    alice, bob, cara, dan = players[0], players[1], players[2], players[3]

    # Session 1 (yesterday): 1 finished match (Alice & Bob win 21-15)
    s1 = Session.objects.create(club=club, venue="Hall A", date=today - timedelta(days=1), active=False)
    c1 = Court.objects.create(session=s1, number=1, active=True)
    for p in (alice, bob, cara, dan):
        PlayerSession.objects.create(session=s1, player=p, pause=False, paid=True)

    m1 = Match.objects.create(court=c1)
    m1_t1 = MatchTeam.objects.create(match=m1, team_number=1)
    m1_t2 = MatchTeam.objects.create(match=m1, team_number=2)
    MatchParticipant.objects.bulk_create(
        [
            MatchParticipant(match_team=m1_t1, player=alice),
            MatchParticipant(match_team=m1_t1, player=bob),
            MatchParticipant(match_team=m1_t2, player=cara),
            MatchParticipant(match_team=m1_t2, player=dan),
        ]
    )
    alice_mu_before_m1 = alice.mu
    finish_match_service(s1, m1.id, 21, 15)
    alice.refresh_from_db()
    assert alice.mu > alice_mu_before_m1

    mp1_alice = MatchParticipant.objects.get(match_team=m1_t1, player=alice)
    assert mp1_alice.mu_before == alice_mu_before_m1
    assert mp1_alice.mu_after == alice.mu
    assert mp1_alice.sigma_before == Decimal("4.00")
    assert mp1_alice.sigma_after == alice.sigma

    # Session 2 (today): 2 matches — Alice loses m2 (14-21), then m3 is cancelled (5-4)
    s2 = Session.objects.create(club=club, venue="Hall B", date=today, active=True)
    c2 = Court.objects.create(session=s2, number=1, active=True)
    for p in (alice, bob, cara, dan):
        PlayerSession.objects.create(session=s2, player=p, pause=False, paid=True)

    m2 = Match.objects.create(court=c2)
    m2_t1 = MatchTeam.objects.create(match=m2, team_number=1)
    m2_t2 = MatchTeam.objects.create(match=m2, team_number=2)
    MatchParticipant.objects.bulk_create(
        [
            MatchParticipant(match_team=m2_t1, player=alice),
            MatchParticipant(match_team=m2_t1, player=cara),
            MatchParticipant(match_team=m2_t2, player=bob),
            MatchParticipant(match_team=m2_t2, player=dan),
        ]
    )
    alice_mu_before_m2 = alice.mu
    finish_match_service(s2, m2.id, 14, 21)
    alice.refresh_from_db()
    assert alice.mu < alice_mu_before_m2

    m3 = Match.objects.create(court=c2)
    m3_t1 = MatchTeam.objects.create(match=m3, team_number=1)
    m3_t2 = MatchTeam.objects.create(match=m3, team_number=2)
    MatchParticipant.objects.bulk_create(
        [
            MatchParticipant(match_team=m3_t1, player=alice),
            MatchParticipant(match_team=m3_t1, player=dan),
            MatchParticipant(match_team=m3_t2, player=bob),
            MatchParticipant(match_team=m3_t2, player=cara),
        ]
    )
    finish_match_service(s2, m3.id, 5, 4)
    mp3_alice = MatchParticipant.objects.get(match_team=m3_t1, player=alice)
    assert mp3_alice.mu_before is None
    assert mp3_alice.mu_after is None

    # 1. Linked member views their own player profile (paginated, page_size=2)
    client.force_login(member_acct)
    resp = client.get("/api/tracker/clubs/ranked/player-profile?page=1&page_size=2")
    assert resp.status_code == 200
    data = resp.json()
    assert data["is_admin"] is False
    assert data["has_linked_player"] is True
    assert data["linked_player_id"] == alice.id
    assert data["player"]["id"] == alice.id
    # Bob won both m1 and m2 so he overtook Alice for #1 (black_diamond); Alice is now #2 (black)
    assert data["player"]["skill_tier"] == "black"
    assert data["player"]["games_played"] == 2
    assert data["player"]["wins"] == 1
    assert data["player"]["losses"] == 1
    assert data["player"]["win_rate"] == 50.0
    # Latest tracked session (s2) had only m2 (a loss), so recent_mu_delta is negative
    assert Decimal(data["player"]["recent_mu_delta"]) < Decimal("0.00")

    # Rating history is chronological (oldest -> newest) and excludes cancelled m3
    assert [pt["match_id"] for pt in data["rating_history"]] == [m1.id, m2.id]
    assert Decimal(data["rating_history"][0]["mu_delta"]) > Decimal("0.00")
    assert Decimal(data["rating_history"][1]["mu_delta"]) < Decimal("0.00")

    # Paginated match history is most-recent first (m3, m2 on page 1; m1 on page 2)
    assert data["matches"]["total"] == 3
    assert data["matches"]["total_pages"] == 2
    assert data["matches"]["has_next"] is True
    assert data["matches"]["has_previous"] is False
    assert [m["match_id"] for m in data["matches"]["items"]] == [m3.id, m2.id]
    assert data["matches"]["items"][0]["outcome"] == "cancelled"
    assert data["matches"]["items"][0]["mu_delta"] is None
    assert data["matches"]["items"][1]["outcome"] == "loss"
    assert Decimal(data["matches"]["items"][1]["mu_delta"]) < Decimal("0.00")
    # Other players in match history have skill_tier but NOT exact mu
    for p in data["matches"]["items"][1]["team1"] + data["matches"]["items"][1]["team2"]:
        assert p["mu"] is None
        assert p["skill_tier"] in {"black_diamond", "black", "red", "blue", "green"}

    # Page 2 returns m1
    resp_p2 = client.get("/api/tracker/clubs/ranked/player-profile?page=2&page_size=2")
    assert resp_p2.status_code == 200
    p2_data = resp_p2.json()
    assert [m["match_id"] for m in p2_data["matches"]["items"]] == [m1.id]
    assert p2_data["matches"]["items"][0]["outcome"] == "win"
    assert Decimal(p2_data["matches"]["items"][0]["mu_delta"]) > Decimal("0.00")

    # 2. Regular member CANNOT inspect another player's profile
    forbidden = client.get(f"/api/tracker/clubs/ranked/player-profile?player_id={bob.id}")
    assert forbidden.status_code == 403

    # 3. Unlinked member gets clean empty state (HTTP 200)
    client.force_login(unlinked_acct)
    unlinked_resp = client.get("/api/tracker/clubs/ranked/player-profile")
    assert unlinked_resp.status_code == 200
    unlinked_data = unlinked_resp.json()
    assert unlinked_data["has_linked_player"] is False
    assert unlinked_data["player"] is None
    assert unlinked_data["rating_history"] == []
    assert unlinked_data["matches"]["items"] == []

    # 4. Club admin CAN inspect any club player's profile and sees skill_tiers across players/state/summary
    client.force_login(owner)
    admin_view = client.get(f"/api/tracker/clubs/ranked/player-profile?player_id={bob.id}")
    assert admin_view.status_code == 200
    assert admin_view.json()["player"]["id"] == bob.id
    assert admin_view.json()["player"]["skill_tier"] == "black_diamond"
    assert admin_view.json()["is_admin"] is True

    players_resp = client.get("/api/tracker/clubs/ranked/players")
    assert players_resp.status_code == 200
    tiers_by_id = {p["id"]: p["skill_tier"] for p in players_resp.json()}
    assert tiers_by_id[bob.id] == "black_diamond"
    assert tiers_by_id[alice.id] == "black"
    assert tiers_by_id[players[-1].id] == "green"

    state_resp = client.get(f"/api/tracker/sessions/{s2.uuid}/state")
    assert state_resp.status_code == 200
    assert state_resp.json()["history"][0]["team1"][0]["skill_tier"] is not None

    summary_resp = client.get(f"/api/tracker/sessions/{s2.uuid}/summary")
    assert summary_resp.status_code == 200
    assert summary_resp.json()["leaderboard"][0]["skill_tier"] is not None
