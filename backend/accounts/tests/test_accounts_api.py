import json

import pytest

from accounts.models import Account, Club, ClubMembership
from tracker.models import Player


def post_json(client, url: str, data: dict):
    return client.post(url, data=json.dumps(data), content_type="application/json")


@pytest.mark.django_db
def test_signup_login_logout_and_me(client):
    resp = post_json(
        client,
        "/api/accounts/signup",
        {
            "email": "Owner@Example.com",
            "password": "StrongPassword123!",
            "display_name": "Wai",
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["email"] == "owner@example.com"
    assert body["display_name"] == "Wai"
    assert body["email_verified"] is False

    # Duplicate email rejected
    dup = post_json(
        client,
        "/api/accounts/signup",
        {"email": "owner@example.com", "password": "StrongPassword123!"},
    )
    assert dup.status_code == 409

    # Authenticated /me
    me = client.get("/api/accounts/me")
    assert me.status_code == 200
    assert me.json()["email"] == "owner@example.com"

    # Logout invalidates session
    out = client.post("/api/accounts/logout")
    assert out.status_code == 200
    assert client.get("/api/accounts/me").status_code == 401

    # Login restores session
    login_resp = post_json(
        client,
        "/api/accounts/login",
        {"email": "OWNER@example.com", "password": "StrongPassword123!"},
    )
    assert login_resp.status_code == 200
    assert login_resp.json()["email"] == "owner@example.com"


@pytest.mark.django_db
def test_club_creation_join_request_and_admin_player_linking(client):
    # 1. Owner signs up and creates a club
    owner = Account.objects.create_user(
        email="owner@club.com",
        password="StrongPassword123!",
        display_name="Club Owner",
    )
    client.force_login(owner)

    create_resp = post_json(
        client,
        "/api/accounts/clubs",
        {"name": "London Smash", "max_courts": 6},
    )
    assert create_resp.status_code == 201
    club_data = create_resp.json()
    assert club_data["slug"] == "london-smash"
    assert club_data["max_courts"] == 6

    club = Club.objects.get(slug="london-smash")
    owner_membership = ClubMembership.objects.get(club=club, account=owner)
    assert owner_membership.role == ClubMembership.Role.OWNER
    assert owner_membership.status == ClubMembership.Status.APPROVED

    # Admin already imported/added Alice as an unlinked player profile
    alice_player = Player.objects.create(club=club, name="Alice", gender="F")
    assert alice_player.account is None
    assert alice_player.verified is False

    # 2. Alice signs up and requests to join the club
    alice = Account.objects.create_user(
        email="alice@example.com",
        password="StrongPassword123!",
        display_name="Alice",
    )
    client.force_login(alice)

    join_resp = client.post("/api/accounts/clubs/london-smash/join")
    assert join_resp.status_code == 201
    membership_id = join_resp.json()["id"]
    assert join_resp.json()["status"] == "pending"

    # Duplicate join request rejected
    assert client.post("/api/accounts/clubs/london-smash/join").status_code == 409

    # Pending member cannot access admin memberships endpoint
    assert client.get("/api/accounts/clubs/london-smash/memberships").status_code == 403

    # 3. Owner reviews pending join request and links Alice's Player profile
    client.force_login(owner)

    pending_list = client.get("/api/accounts/clubs/london-smash/memberships?status=pending")
    assert pending_list.status_code == 200
    assert len(pending_list.json()) == 1
    assert pending_list.json()[0]["email"] == "alice@example.com"

    review_resp = post_json(
        client,
        f"/api/accounts/clubs/london-smash/memberships/{membership_id}/review",
        {"action": "approve", "player_id": alice_player.id},
    )
    assert review_resp.status_code == 200
    reviewed = review_resp.json()
    assert reviewed["status"] == "approved"
    assert reviewed["linked_player"] == {
        "id": alice_player.id,
        "name": "Alice",
        "verified": True,
    }

    alice_player.refresh_from_db()
    assert alice_player.account_id == alice.id
    assert alice_player.verified is True

    # 4. Alice sees her approved membership & linked player in /me
    client.force_login(alice)
    me_data = client.get("/api/accounts/me").json()
    assert len(me_data["memberships"]) == 1
    assert me_data["memberships"][0]["status"] == "approved"
    assert me_data["memberships"][0]["linked_player"]["id"] == alice_player.id


@pytest.mark.django_db
def test_admin_cannot_link_player_from_another_club_or_already_claimed(client):
    owner_a = Account.objects.create_user(email="a@club.com", password="StrongPassword123!")
    member = Account.objects.create_user(email="m@club.com", password="StrongPassword123!")
    other_member = Account.objects.create_user(email="o@club.com", password="StrongPassword123!")

    club_a = Club.objects.create(name="Club A", slug="club-a")
    club_b = Club.objects.create(name="Club B", slug="club-b")

    ClubMembership.objects.create(
        club=club_a,
        account=owner_a,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )
    m_membership = ClubMembership.objects.create(
        club=club_a,
        account=member,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )

    player_in_club_b = Player.objects.create(club=club_b, name="Bob")
    already_claimed = Player.objects.create(
        club=club_a,
        name="Charlie",
        account=other_member,
        verified=True,
    )
    free_player = Player.objects.create(club=club_a, name="Dana")

    client.force_login(owner_a)

    # Cross-club player linking must fail with 404
    cross = post_json(
        client,
        f"/api/accounts/clubs/club-a/memberships/{m_membership.id}/link-player",
        {"player_id": player_in_club_b.id},
    )
    assert cross.status_code == 404

    # Already claimed player must fail with 409
    claimed = post_json(
        client,
        f"/api/accounts/clubs/club-a/memberships/{m_membership.id}/link-player",
        {"player_id": already_claimed.id},
    )
    assert claimed.status_code == 409

    # Valid link succeeds, and unlinking clears account & verified
    ok = post_json(
        client,
        f"/api/accounts/clubs/club-a/memberships/{m_membership.id}/link-player",
        {"player_id": free_player.id},
    )
    assert ok.status_code == 200
    assert ok.json()["linked_player"]["id"] == free_player.id

    unlink = post_json(
        client,
        f"/api/accounts/clubs/club-a/memberships/{m_membership.id}/link-player",
        {"player_id": None},
    )
    assert unlink.status_code == 200
    assert unlink.json()["linked_player"] is None
    free_player.refresh_from_db()
    assert free_player.account is None
    assert free_player.verified is False
