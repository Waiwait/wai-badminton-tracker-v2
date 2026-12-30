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
    s1 = Session.objects.create(club=club_a, date=date(2026, 12, 10), active=True)
    ps_alice = PlayerSession.objects.create(session=s1, player=alice, games_played=3, paid=False)
    PlayerSession.objects.create(session=s1, player=bob, games_played=2, paid=True)

    client.force_login(owner_a)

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

    # Session list includes accurate player_count and match_count
    listed = client.get("/api/tracker/clubs/club-a/sessions").json()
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


