import base64
import json
import re
import time
from datetime import timedelta
from urllib.parse import parse_qs, urlparse

import pytest
from django.core import mail
from django.utils import timezone

from accounts.models import Account, Club, ClubMembership, EmailLoginChallenge
from tracker.models import Player


def post_json(client, url: str, data: dict):
    return client.post(url, data=json.dumps(data), content_type="application/json")


def patch_json(client, url: str, data: dict):
    return client.patch(url, data=json.dumps(data), content_type="application/json")


def make_fake_id_token(claims: dict) -> str:
    header = base64.urlsafe_b64encode(json.dumps({"alg": "RS256"}).encode()).rstrip(b"=").decode()
    payload = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=").decode()
    return f"{header}.{payload}.fake-signature"
@pytest.mark.django_db
def test_password_signup_and_login_endpoints_are_removed(client):
    signup_resp = post_json(
        client,
        "/api/accounts/signup",
        {"email": "a@example.com", "password": "StrongPassword123!"},
    )
    login_resp = post_json(
        client,
        "/api/accounts/login",
        {"email": "a@example.com", "password": "StrongPassword123!"},
    )
    assert signup_resp.status_code == 404
    assert login_resp.status_code == 404


@pytest.mark.django_db
def test_auth_config_reflects_enabled_providers(client, settings):
    settings.GOOGLE_CLIENT_ID = ""
    settings.GOOGLE_CLIENT_SECRET = ""
    resp = client.get("/api/accounts/auth-config")
    assert resp.status_code == 200
    assert resp.json() == {"google_enabled": False, "email_enabled": True}

    settings.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com"
    settings.GOOGLE_CLIENT_SECRET = "client-secret"
    resp = client.get("/api/accounts/auth-config")
    assert resp.status_code == 200
    assert resp.json() == {"google_enabled": True, "email_enabled": True}


@pytest.mark.django_db
def test_passwordless_email_code_login_logout_and_profile_update(client):
    mail.outbox.clear()
    invite_club = Club.objects.create(name="Invite Club", slug="invite-club")

    # Invalid email rejected
    bad_email = post_json(client, "/api/accounts/email/request", {"email": "not-an-email"})
    assert bad_email.status_code == 400

    # Unknown email without an invite link is blocked before any email is sent
    blocked_resp = post_json(client, "/api/accounts/email/request", {"email": "Owner@Example.com"})
    assert blocked_resp.status_code == 403
    assert len(mail.outbox) == 0

    # Request challenge with a valid club invite token
    req_resp = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "Owner@Example.com", "invite_token": invite_club.invite_token},
    )
    assert req_resp.status_code == 200
    assert req_resp.json()["status"] == "sent"
    assert len(mail.outbox) == 1

    sent = mail.outbox[0]
    assert sent.to == ["owner@example.com"]
    code_match = re.search(r"\b(\d{6})\b", sent.subject)
    assert code_match is not None
    code = code_match.group(1)

    # Immediate resend hits cooldown
    resend_too_fast = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "owner@example.com", "invite_token": invite_club.invite_token},
    )
    assert resend_too_fast.status_code == 429

    # Wrong code fails
    wrong = post_json(
        client,
        "/api/accounts/email/verify",
        {"email": "owner@example.com", "code": "000000" if code != "000000" else "999999"},
    )
    assert wrong.status_code == 400

    # Valid code signs in, creates verified account, and auto-approves into invite club
    verify_resp = post_json(
        client,
        "/api/accounts/email/verify",
        {"email": "OWNER@example.com", "code": f"{code[:3]} {code[3:]}"},
    )
    assert verify_resp.status_code == 200
    body = verify_resp.json()
    assert body["email"] == "owner@example.com"
    assert body["email_verified"] is True
    assert body["is_superuser"] is False
    assert body["can_create_clubs"] is False
    assert body["invited_club_slug"] == "invite-club"
    assert any(
        m["club"]["slug"] == "invite-club" and m["status"] == "approved"
        for m in body["memberships"]
    )

    account = Account.objects.get(email="owner@example.com")
    assert not account.has_usable_password()

    # Replaying the same code fails (single-use)
    replay = post_json(
        client,
        "/api/accounts/email/verify",
        {"email": "owner@example.com", "code": code},
    )
    assert replay.status_code == 400

    # Authenticated /me & PATCH /me display_name
    me_resp = client.get("/api/accounts/me")
    assert me_resp.status_code == 200
    assert me_resp.json()["email"] == "owner@example.com"

    patch_resp = patch_json(client, "/api/accounts/me", {"display_name": "Wai"})
    assert patch_resp.status_code == 200
    assert patch_resp.json()["display_name"] == "Wai"

    # Logout invalidates session
    out = client.post("/api/accounts/logout")
    assert out.status_code == 200
    assert client.get("/api/accounts/me").status_code == 401


@pytest.mark.django_db
def test_passwordless_magic_link_and_expiry_and_bruteforce_lockout(client, settings):
    settings.EMAIL_LOGIN_RESEND_COOLDOWN_SECONDS = 0
    settings.EMAIL_LOGIN_MAX_CODE_ATTEMPTS = 2
    mail.outbox.clear()
    invite_club = Club.objects.create(name="Magic Club", slug="magic-club")

    resp = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "magic@example.com", "invite_token": invite_club.invite_token},
    )
    assert resp.status_code == 200
    assert len(mail.outbox) == 1

    url_match = re.search(r"https?://[^\s]+/auth/verify\?token=([A-Za-z0-9_\-%]+)", mail.outbox[0].body)
    assert url_match is not None
    parsed = urlparse(url_match.group(0))
    token = parse_qs(parsed.query)["token"][0]

    # Verify via magic link token
    verify_resp = post_json(client, "/api/accounts/email/verify", {"token": token})
    assert verify_resp.status_code == 200
    assert verify_resp.json()["email"] == "magic@example.com"
    assert verify_resp.json()["email_verified"] is True
    assert verify_resp.json()["invited_club_slug"] == "magic-club"

    # Replay magic link fails
    assert post_json(client, "/api/accounts/email/verify", {"token": token}).status_code == 400

    # Expired challenge cannot be verified (existing account signs in without invite token)
    Account.objects.create_user(email="expired@example.com", password=None)
    mail.outbox.clear()
    post_json(client, "/api/accounts/email/request", {"email": "expired@example.com"})
    expired_match = re.search(r"https?://[^\s]+/auth/verify\?token=([A-Za-z0-9_\-%]+)", mail.outbox[0].body)
    expired_token = parse_qs(urlparse(expired_match.group(0)).query)["token"][0]
    EmailLoginChallenge.objects.filter(email="expired@example.com").update(
        expires_at=timezone.now() - timedelta(minutes=1)
    )
    assert post_json(client, "/api/accounts/email/verify", {"token": expired_token}).status_code == 400

    # Brute-force lockout invalidates challenge after max attempts
    Account.objects.create_user(email="lockout@example.com", password=None)
    mail.outbox.clear()
    post_json(client, "/api/accounts/email/request", {"email": "lockout@example.com"})
    code = re.search(r"\b(\d{6})\b", mail.outbox[0].subject).group(1)
    bad_code = "000000" if code != "000000" else "999999"

    assert post_json(
        client, "/api/accounts/email/verify", {"email": "lockout@example.com", "code": bad_code}
    ).status_code == 400
    assert post_json(
        client, "/api/accounts/email/verify", {"email": "lockout@example.com", "code": bad_code}
    ).status_code == 400
    # Even the correct code is now invalidated
    assert post_json(
        client, "/api/accounts/email/verify", {"email": "lockout@example.com", "code": code}
    ).status_code == 400


@pytest.mark.django_db
def test_google_oauth_start_callback_linking_and_security(client, settings, monkeypatch):
    invite_club = Club.objects.create(name="Google Club", slug="google-club")

    # Unconfigured Google OAuth redirects to login error
    settings.GOOGLE_CLIENT_ID = ""
    settings.GOOGLE_CLIENT_SECRET = ""
    unconf = client.get("/api/accounts/google/start")
    assert unconf.status_code == 302
    assert "/login?error=google_not_configured" in unconf["Location"]

    # Configure Google OAuth
    settings.GOOGLE_CLIENT_ID = "test-google-client-id"
    settings.GOOGLE_CLIENT_SECRET = "test-google-client-secret"

    # Start OAuth with an unsafe open-redirect `next` (should be sanitized to "/")
    start = client.get("/api/accounts/google/start?next=https://evil.example/phish")
    assert start.status_code == 302
    auth_url = urlparse(start["Location"])
    assert auth_url.netloc == "accounts.google.com"
    qs = parse_qs(auth_url.query)
    assert qs["client_id"] == ["test-google-client-id"]
    assert qs["code_challenge_method"] == ["S256"]
    assert qs["state"][0]

    # Mismatched state is rejected
    bad_state = client.get("/api/accounts/google/callback?code=abc&state=wrong-state")
    assert bad_state.status_code == 302
    assert "/login?error=google_state_mismatch" in bad_state["Location"]
    assert client.get("/api/accounts/me").status_code == 401

    # Restart OAuth with a valid club invite and relative `next` path
    start2 = client.get(
        f"/api/accounts/google/start?next=/onboarding&invite={invite_club.invite_token}"
    )
    state2 = parse_qs(urlparse(start2["Location"]).query)["state"][0]

    fake_id_token = make_fake_id_token(
        {
            "iss": "https://accounts.google.com",
            "aud": "test-google-client-id",
            "exp": int(time.time()) + 3600,
            "sub": "google-sub-12345",
            "email": "GooglePlayer@Example.com",
            "email_verified": True,
            "name": "Alex Chen",
        }
    )
    monkeypatch.setattr(
        "accounts.api.exchange_google_code",
        lambda **kwargs: {"id_token": fake_id_token, "access_token": "tok"},
    )

    callback = client.get(f"/api/accounts/google/callback?code=valid-code&state={state2}")
    assert callback.status_code == 302
    assert callback["Location"].endswith("/onboarding")

    me = client.get("/api/accounts/me")
    assert me.status_code == 200
    assert me.json()["email"] == "googleplayer@example.com"
    assert me.json()["display_name"] == "Alex Chen"
    assert me.json()["email_verified"] is True

    account = Account.objects.get(email="googleplayer@example.com")
    assert account.google_sub == "google-sub-12345"
    assert not account.has_usable_password()
    assert ClubMembership.objects.filter(
        club=invite_club,
        account=account,
        status=ClubMembership.Status.APPROVED,
    ).exists()

    # Existing email-only account seamlessly links google_sub on Google sign-in without invite
    client.post("/api/accounts/logout")
    existing = Account.objects.create_user(email="existing@example.com", password=None)

    start3 = client.get("/api/accounts/google/start")
    state3 = parse_qs(urlparse(start3["Location"]).query)["state"][0]
    link_id_token = make_fake_id_token(
        {
            "iss": "https://accounts.google.com",
            "aud": "test-google-client-id",
            "exp": int(time.time()) + 3600,
            "sub": "google-sub-existing",
            "email": "existing@example.com",
            "email_verified": True,
            "name": "Existing User",
        }
    )
    monkeypatch.setattr(
        "accounts.api.exchange_google_code",
        lambda **kwargs: {"id_token": link_id_token, "access_token": "tok"},
    )
    cb3 = client.get(f"/api/accounts/google/callback?code=valid-code&state={state3}")
    assert cb3.status_code == 302
    assert cb3["Location"].endswith("/")

    existing.refresh_from_db()
    assert existing.google_sub == "google-sub-existing"
    assert existing.email_verified is True
    assert existing.display_name == "Existing User"
    assert Account.objects.filter(email="existing@example.com").count() == 1

    # User cancelling Google consent redirects cleanly
    start4 = client.get("/api/accounts/google/start")
    assert start4.status_code == 302
    cancelled = client.get("/api/accounts/google/callback?error=access_denied")
    assert cancelled.status_code == 302
    assert "/login?error=google_cancelled" in cancelled["Location"]


@pytest.mark.django_db
def test_club_creation_join_request_and_admin_player_linking(client):
    # 1. Owner with club creator permission creates a club
    owner = Account.objects.create_user(
        email="owner@club.com",
        password=None,
        display_name="Club Owner",
        email_verified=True,
        can_create_clubs=True,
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

    # 2. Alice signs in and requests to join the club
    alice = Account.objects.create_user(
        email="alice@example.com",
        password=None,
        display_name="Alice",
        email_verified=True,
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
    pending_payload = pending_list.json()
    assert pending_payload["total"] == 1
    assert pending_payload["pending_count"] == 1
    assert len(pending_payload["items"]) == 1
    assert pending_payload["items"][0]["email"] == "alice@example.com"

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
    owner_a = Account.objects.create_user(email="a@club.com", password=None)
    member = Account.objects.create_user(email="m@club.com", password=None)
    other_member = Account.objects.create_user(email="o@club.com", password=None)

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


@pytest.mark.django_db
def test_club_creation_restricted_to_granted_users_and_superadmins(client):
    regular = Account.objects.create_user(
        email="regular@example.com",
        password="StrongPassword123!",
        display_name="Regular User",
    )
    superadmin = Account.objects.create_superuser(
        email="super@example.com",
        password="StrongPassword123!",
        display_name="Super Admin",
    )

    # Regular user cannot create a club by default
    client.force_login(regular)
    denied = post_json(client, "/api/accounts/clubs", {"name": "Blocked Club"})
    assert denied.status_code == 403
    assert not Club.objects.filter(slug="blocked-club").exists()

    # Superadmin grants club creation permission via global admin API
    client.force_login(superadmin)
    grant = patch_json(
        client,
        f"/api/accounts/admin/users/{regular.id}",
        {"can_create_clubs": True},
    )
    assert grant.status_code == 200
    assert grant.json()["can_create_clubs"] is True

    # Now regular user can create a club
    client.force_login(regular)
    me_body = client.get("/api/accounts/me").json()
    assert me_body["can_create_clubs"] is True
    assert me_body["is_superuser"] is False

    allowed = post_json(client, "/api/accounts/clubs", {"name": "Allowed Club"})
    assert allowed.status_code == 201
    assert allowed.json()["slug"] == "allowed-club"

    # Revoking permission prevents creating any more clubs
    client.force_login(superadmin)
    revoke = patch_json(
        client,
        f"/api/accounts/admin/users/{regular.id}",
        {"can_create_clubs": False},
    )
    assert revoke.status_code == 200
    assert revoke.json()["can_create_clubs"] is False

    client.force_login(regular)
    denied_again = post_json(client, "/api/accounts/clubs", {"name": "Second Club"})
    assert denied_again.status_code == 403

    # Superadmin can always create clubs
    client.force_login(superadmin)
    super_club = post_json(client, "/api/accounts/clubs", {"name": "Super Club"})
    assert super_club.status_code == 201


@pytest.mark.django_db
def test_global_admin_panel_access_controls_and_endpoints(client):
    regular = Account.objects.create_user(
        email="player@example.com",
        password="StrongPassword123!",
        display_name="Player One",
    )
    club_creator = Account.objects.create_user(
        email="creator@example.com",
        password="StrongPassword123!",
        display_name="Club Creator",
        can_create_clubs=True,
    )
    superadmin = Account.objects.create_superuser(
        email="boss@example.com",
        password="StrongPassword123!",
        display_name="Platform Boss",
    )

    club = Club.objects.create(name="Ace Club", slug="ace-club")
    ClubMembership.objects.create(
        club=club,
        account=club_creator,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )
    ClubMembership.objects.create(
        club=club,
        account=regular,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    Player.objects.create(club=club, name="Player One", gender="M")

    # Unauthenticated requests rejected with 401
    assert client.get("/api/accounts/admin/users").status_code == 401
    assert client.get("/api/accounts/admin/clubs").status_code == 401

    # Regular user and non-superadmin club creator rejected with 403
    for account in (regular, club_creator):
        client.force_login(account)
        assert client.get("/api/accounts/admin/users").status_code == 403
        assert (
            patch_json(
                client,
                f"/api/accounts/admin/users/{regular.id}",
                {"can_create_clubs": True},
            ).status_code
            == 403
        )
        assert client.get("/api/accounts/admin/clubs").status_code == 403

    # Superadmin can list, filter, search, and paginate users
    client.force_login(superadmin)
    users_resp = client.get("/api/accounts/admin/users")
    assert users_resp.status_code == 200
    users_payload = users_resp.json()
    assert users_payload["total"] == 3
    assert users_payload["total_users"] == 3
    assert users_payload["club_creator_count"] == 2
    assert users_payload["superadmin_count"] == 1
    users_data = users_payload["items"]
    assert len(users_data) == 3
    assert users_data[0]["email"] == "boss@example.com"
    assert users_data[0]["is_superuser"] is True

    # Pagination & role_filter on global users
    paged_users = client.get("/api/accounts/admin/users?page=2&page_size=2").json()
    assert paged_users["total"] == 3
    assert paged_users["total_pages"] == 2
    assert paged_users["has_previous"] is True
    assert paged_users["has_next"] is False
    assert len(paged_users["items"]) == 1

    regular_only = client.get("/api/accounts/admin/users?role_filter=regular").json()
    assert [u["email"] for u in regular_only["items"]] == ["player@example.com"]

    search_resp = client.get("/api/accounts/admin/users?q=creator")
    assert search_resp.status_code == 200
    assert [u["email"] for u in search_resp.json()["items"]] == ["creator@example.com"]
    assert search_resp.json()["items"][0]["clubs"][0]["club_slug"] == "ace-club"

    # Superadmin cannot demote or deactivate themselves, or strip can_create_clubs from a superadmin
    assert (
        patch_json(
            client,
            f"/api/accounts/admin/users/{superadmin.id}",
            {"is_superuser": False},
        ).status_code
        == 400
    )
    assert (
        patch_json(
            client,
            f"/api/accounts/admin/users/{superadmin.id}",
            {"is_active": False},
        ).status_code
        == 400
    )
    assert (
        patch_json(
            client,
            f"/api/accounts/admin/users/{superadmin.id}",
            {"can_create_clubs": False},
        ).status_code
        == 400
    )

    # Superadmin can promote and demote another user
    promote = patch_json(
        client,
        f"/api/accounts/admin/users/{regular.id}",
        {"is_superuser": True},
    )
    assert promote.status_code == 200
    assert promote.json()["is_superuser"] is True
    assert promote.json()["can_create_clubs"] is True

    regular.refresh_from_db()
    assert regular.is_superuser is True
    assert regular.is_staff is True
    assert regular.can_create_clubs is True

    demote = patch_json(
        client,
        f"/api/accounts/admin/users/{regular.id}",
        {"is_superuser": False},
    )
    assert demote.status_code == 200
    assert demote.json()["is_superuser"] is False

    # Superadmin can list, search, and paginate clubs with summary metrics and owners
    clubs_resp = client.get("/api/accounts/admin/clubs")
    assert clubs_resp.status_code == 200
    clubs_payload = clubs_resp.json()
    assert clubs_payload["total"] == 2
    clubs_data = clubs_payload["items"]
    assert len(clubs_data) == 2
    by_slug = {c["slug"]: c for c in clubs_data}
    assert by_slug["admins"]["is_admin_club"] is True
    assert by_slug["ace-club"]["is_admin_club"] is False
    assert by_slug["ace-club"]["member_count"] == 2
    assert by_slug["ace-club"]["player_count"] == 1
    assert by_slug["ace-club"]["session_count"] == 0

    clubs_search = client.get("/api/accounts/admin/clubs?q=creator@example.com").json()
    assert [c["slug"] for c in clubs_search["items"]] == ["ace-club"]
    assert by_slug["ace-club"]["owners"] == ["creator@example.com"]


@pytest.mark.django_db
def test_brevo_http_api_email_delivery_and_error_handling(client, settings, monkeypatch):
    settings.BREVO_API_KEY = "xkeysib-test-key"
    settings.DEFAULT_FROM_EMAIL = "WBT <clubsender@gmail.com>"
    settings.EMAIL_LOGIN_RESEND_COOLDOWN_SECONDS = 0
    invite_club = Club.objects.create(name="Brevo Club", slug="brevo-club")

    captured: dict = {}

    class DummyResponse:
        status = 201

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return b'{"messageId": "<abc@brevo>"}'

    def fake_urlopen(req, timeout=10):
        captured["url"] = req.full_url
        captured["headers"] = {k.lower(): v for k, v in req.header_items()}
        captured["body"] = json.loads(req.data.decode("utf-8"))
        return DummyResponse()

    monkeypatch.setattr("accounts.auth_services.urllib_request.urlopen", fake_urlopen)

    resp = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "Player@Example.com", "invite_token": invite_club.invite_token},
    )
    assert resp.status_code == 200
    assert captured["url"] == "https://api.brevo.com/v3/smtp/email"
    assert captured["headers"]["api-key"] == "xkeysib-test-key"
    assert captured["body"]["sender"] == {
        "name": "WBT",
        "email": "clubsender@gmail.com",
    }
    assert captured["body"]["to"] == [{"email": "player@example.com"}]
    assert "textContent" in captured["body"]
    assert "htmlContent" in captured["body"]

    # Bare sender email (without display name) also parses cleanly
    settings.DEFAULT_FROM_EMAIL = "bare-sender@gmail.com"
    resp2 = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "player2@example.com", "invite_token": invite_club.invite_token},
    )
    assert resp2.status_code == 200
    assert captured["body"]["sender"] == {
        "name": "WBT",
        "email": "bare-sender@gmail.com",
    }

    # Unconfigured localhost sender fails fast with 503 and cleans up challenge
    settings.DEFAULT_FROM_EMAIL = "WBT <noreply@localhost>"
    bad_sender = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "player3@example.com", "invite_token": invite_club.invite_token},
    )
    assert bad_sender.status_code == 503
    assert not EmailLoginChallenge.objects.filter(email="player3@example.com").exists()


@pytest.mark.django_db
def test_emails_cannot_clash_across_case_or_providers(client, settings, monkeypatch):
    from django.db import IntegrityError, transaction

    settings.GOOGLE_CLIENT_ID = "test-google-client-id"
    settings.GOOGLE_CLIENT_SECRET = "test-google-client-secret"
    settings.EMAIL_LOGIN_RESEND_COOLDOWN_SECONDS = 0
    invite_club = Club.objects.create(name="Identity Club", slug="identity-club")

    # 1. Direct model creation normalizes email to lowercase and blocks case-insensitive duplicates
    first = Account.objects.create(email="  MixedCase@Example.COM  ")
    assert first.email == "mixedcase@example.com"

    with pytest.raises(IntegrityError), transaction.atomic():
        Account.objects.create(email="MIXEDCASE@example.com")

    # Even bypassing save() via raw bulk_create is blocked by the DB functional unique constraint
    with pytest.raises(IntegrityError), transaction.atomic():
        Account.objects.bulk_create([Account(email="MixedCase@Example.com")])

    # 2. Google login followed by passwordless email login with different casing hits the SAME account
    start = client.get(f"/api/accounts/google/start?invite={invite_club.invite_token}")
    state = parse_qs(urlparse(start["Location"]).query)["state"][0]
    google_id_token = make_fake_id_token(
        {
            "iss": "https://accounts.google.com",
            "aud": "test-google-client-id",
            "exp": int(time.time()) + 3600,
            "sub": "sub-alice-001",
            "email": "Alice.Player@Gmail.com",
            "email_verified": True,
            "name": "Alice",
        }
    )
    monkeypatch.setattr(
        "accounts.api.exchange_google_code",
        lambda **kwargs: {"id_token": google_id_token, "access_token": "tok"},
    )
    cb = client.get(f"/api/accounts/google/callback?code=ok&state={state}")
    assert cb.status_code == 302
    google_account_id = client.get("/api/accounts/me").json()["id"]
    client.post("/api/accounts/logout")

    # Now sign in via email code using different casing (no invite needed for existing account)
    mail.outbox.clear()
    req_resp = post_json(client, "/api/accounts/email/request", {"email": "ALICE.PLAYER@GMAIL.COM"})
    assert req_resp.status_code == 200
    code = re.search(r"\b(\d{6})\b", mail.outbox[0].subject).group(1)

    verify_resp = post_json(
        client,
        "/api/accounts/email/verify",
        {"email": "alice.player@gmail.com", "code": code},
    )
    assert verify_resp.status_code == 200
    assert verify_resp.json()["id"] == google_account_id
    assert Account.objects.filter(email__iexact="alice.player@gmail.com").count() == 1

    # 3. Different Google sub claiming the same email is rejected with google_conflict
    client.post("/api/accounts/logout")
    start2 = client.get("/api/accounts/google/start")
    state2 = parse_qs(urlparse(start2["Location"]).query)["state"][0]
    impostor_token = make_fake_id_token(
        {
            "iss": "https://accounts.google.com",
            "aud": "test-google-client-id",
            "exp": int(time.time()) + 3600,
            "sub": "sub-different-person-999",
            "email": "alice.player@gmail.com",
            "email_verified": True,
            "name": "Impostor",
        }
    )
    monkeypatch.setattr(
        "accounts.api.exchange_google_code",
        lambda **kwargs: {"id_token": impostor_token, "access_token": "tok"},
    )
    cb2 = client.get(f"/api/accounts/google/callback?code=ok&state={state2}")
    assert cb2.status_code == 302
    assert "/login?error=google_conflict" in cb2["Location"]
    assert client.get("/api/accounts/me").status_code == 401


@pytest.mark.django_db
def test_club_admin_can_promote_demote_and_remove_members(client):
    owner = Account.objects.create_user(email="owner@club.com", password=None)
    admin = Account.objects.create_user(email="admin@club.com", password=None)
    member = Account.objects.create_user(email="member@club.com", password=None)
    pending_user = Account.objects.create_user(email="pending@club.com", password=None)

    club = Club.objects.create(name="Shuttle Club", slug="shuttle-club")
    owner_m = ClubMembership.objects.create(
        club=club,
        account=owner,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )
    admin_m = ClubMembership.objects.create(
        club=club,
        account=admin,
        role=ClubMembership.Role.ADMIN,
        status=ClubMembership.Status.APPROVED,
    )
    member_m = ClubMembership.objects.create(
        club=club,
        account=member,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    pending_m = ClubMembership.objects.create(
        club=club,
        account=pending_user,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.PENDING,
    )
    linked_player = Player.objects.create(
        club=club,
        name="Linked Member",
        account=member,
        verified=True,
    )

    # Non-admin member cannot promote, demote, or remove anyone
    client.force_login(member)
    assert (
        patch_json(
            client,
            f"/api/accounts/clubs/shuttle-club/memberships/{member_m.id}",
            {"role": "admin"},
        ).status_code
        == 403
    )
    assert (
        client.delete(f"/api/accounts/clubs/shuttle-club/memberships/{admin_m.id}").status_code
        == 403
    )

    # Admin can promote a member to admin and demote them back to member
    client.force_login(admin)
    promote = patch_json(
        client,
        f"/api/accounts/clubs/shuttle-club/memberships/{member_m.id}",
        {"role": "admin"},
    )
    assert promote.status_code == 200
    assert promote.json()["role"] == "admin"
    member_m.refresh_from_db()
    assert member_m.role == ClubMembership.Role.ADMIN

    demote = patch_json(
        client,
        f"/api/accounts/clubs/shuttle-club/memberships/{member_m.id}",
        {"role": "member"},
    )
    assert demote.status_code == 200
    assert demote.json()["role"] == "member"
    member_m.refresh_from_db()
    assert member_m.role == ClubMembership.Role.MEMBER

    # Cannot change role of owner, self, or pending membership
    assert (
        patch_json(
            client,
            f"/api/accounts/clubs/shuttle-club/memberships/{owner_m.id}",
            {"role": "member"},
        ).status_code
        == 400
    )
    assert (
        patch_json(
            client,
            f"/api/accounts/clubs/shuttle-club/memberships/{admin_m.id}",
            {"role": "member"},
        ).status_code
        == 400
    )
    assert (
        patch_json(
            client,
            f"/api/accounts/clubs/shuttle-club/memberships/{pending_m.id}",
            {"role": "admin"},
        ).status_code
        == 400
    )

    # Cannot remove owner or self
    assert (
        client.delete(f"/api/accounts/clubs/shuttle-club/memberships/{owner_m.id}").status_code
        == 400
    )
    assert (
        client.delete(f"/api/accounts/clubs/shuttle-club/memberships/{admin_m.id}").status_code
        == 400
    )

    # Removing an approved member unlinks their Player but keeps the Player on the roster
    remove = client.delete(f"/api/accounts/clubs/shuttle-club/memberships/{member_m.id}")
    assert remove.status_code == 200
    assert not ClubMembership.objects.filter(id=member_m.id).exists()
    linked_player.refresh_from_db()
    assert linked_player.account is None
    assert linked_player.verified is False


@pytest.mark.django_db
def test_deleting_linked_player_removes_link_but_keeps_membership(client):
    owner = Account.objects.create_user(email="owner2@club.com", password=None)
    member = Account.objects.create_user(email="member2@club.com", password=None)
    club = Club.objects.create(name="Net Club", slug="net-club")
    ClubMembership.objects.create(
        club=club,
        account=owner,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )
    member_m = ClubMembership.objects.create(
        club=club,
        account=member,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    player = Player.objects.create(
        club=club,
        name="Alex",
        account=member,
        verified=True,
    )

    client.force_login(owner)
    delete_resp = client.delete(f"/api/tracker/clubs/net-club/players/{player.id}")
    assert delete_resp.status_code == 200
    assert not Player.objects.filter(id=player.id).exists()
    assert ClubMembership.objects.filter(id=member_m.id).exists()

    members = client.get("/api/accounts/clubs/net-club/memberships").json()["items"]
    member_entry = next(m for m in members if m["id"] == member_m.id)
    assert member_entry["linked_player"] is None


@pytest.mark.django_db
def test_invite_only_signup_blocks_uninvited_and_auto_approves_club_invites(
    client, settings, monkeypatch
):
    settings.GOOGLE_CLIENT_ID = "test-google-client-id"
    settings.GOOGLE_CLIENT_SECRET = "test-google-client-secret"
    settings.EMAIL_LOGIN_RESEND_COOLDOWN_SECONDS = 0
    mail.outbox.clear()

    owner = Account.objects.create_user(email="club-owner@example.com", password=None)
    club = Club.objects.create(name="East Smash", slug="east-smash")
    other_club = Club.objects.create(name="West Smash", slug="west-smash")
    ClubMembership.objects.create(
        club=club,
        account=owner,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )

    # 1. Unknown email without invite is rejected with 403 and sends ZERO emails
    no_invite_email = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "stranger@example.com"},
    )
    assert no_invite_email.status_code == 403
    assert len(mail.outbox) == 0
    assert not Account.objects.filter(email="stranger@example.com").exists()

    # 2. Unknown Google account without invite redirects to invite_required and creates ZERO accounts
    start_no_invite = client.get("/api/accounts/google/start")
    state_no_invite = parse_qs(urlparse(start_no_invite["Location"]).query)["state"][0]
    stranger_token = make_fake_id_token(
        {
            "iss": "https://accounts.google.com",
            "aud": "test-google-client-id",
            "exp": int(time.time()) + 3600,
            "sub": "google-stranger-sub",
            "email": "google-stranger@example.com",
            "email_verified": True,
            "name": "Stranger",
        }
    )
    monkeypatch.setattr(
        "accounts.api.exchange_google_code",
        lambda **kwargs: {"id_token": stranger_token, "access_token": "tok"},
    )
    cb_no_invite = client.get(f"/api/accounts/google/callback?code=abc&state={state_no_invite}")
    assert cb_no_invite.status_code == 302
    assert "/login?error=invite_required" in cb_no_invite["Location"]
    assert not Account.objects.filter(email="google-stranger@example.com").exists()

    # 3. Public invite preview endpoint returns club details
    preview = client.get(f"/api/accounts/invites/{club.invite_token}")
    assert preview.status_code == 200
    assert preview.json() == {
        "club_name": "East Smash",
        "club_slug": "east-smash",
        "is_admin_club": False,
        "grants_club_creator": False,
    }

    # 4. Invited user signs up via Google -> auto-approved and redirected to club sessions
    start_invited = client.get(f"/api/accounts/google/start?invite={club.invite_token}")
    state_invited = parse_qs(urlparse(start_invited["Location"]).query)["state"][0]
    cb_invited = client.get(f"/api/accounts/google/callback?code=abc&state={state_invited}")
    assert cb_invited.status_code == 302
    assert cb_invited["Location"].endswith("/c/east-smash/sessions")

    me_data = client.get("/api/accounts/me").json()
    assert me_data["email"] == "google-stranger@example.com"
    assert me_data["can_create_clubs"] is False
    assert any(
        m["club"]["slug"] == "east-smash"
        and m["status"] == "approved"
        and m["role"] == "member"
        for m in me_data["memberships"]
    )

    # 5. Joining another club via club code still uses the manual PENDING approval system
    manual_join = client.post("/api/accounts/clubs/west-smash/join")
    assert manual_join.status_code == 201
    assert manual_join.json()["status"] == "pending"

    # 6. Accepting another club's invite URL while signed in upgrades PENDING -> APPROVED
    accept_resp = client.post(f"/api/accounts/invites/{other_club.invite_token}/accept")
    assert accept_resp.status_code == 200
    assert accept_resp.json()["invited_club_slug"] == "west-smash"
    west_membership = next(
        m for m in accept_resp.json()["memberships"] if m["club"]["slug"] == "west-smash"
    )
    assert west_membership["status"] == "approved"

    # 7. Club admin can view, disable, re-enable, and rotate the invite link
    client.force_login(owner)
    inv_get = client.get("/api/accounts/clubs/east-smash/invite")
    assert inv_get.status_code == 200
    old_token = inv_get.json()["invite_token"]
    assert old_token == club.invite_token
    assert inv_get.json()["invite_enabled"] is True

    # Disable blocks new signups
    inv_disable = patch_json(
        client,
        "/api/accounts/clubs/east-smash/invite",
        {"invite_enabled": False},
    )
    assert inv_disable.status_code == 200
    assert inv_disable.json()["invite_enabled"] is False
    assert client.get(f"/api/accounts/invites/{old_token}").status_code == 404
    client.post("/api/accounts/logout")
    disabled_email = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "blocked@example.com", "invite_token": old_token},
    )
    assert disabled_email.status_code == 404
    assert len(mail.outbox) == 0

    # Rotate invalidates old token and enables new token
    client.force_login(owner)
    patch_json(client, "/api/accounts/clubs/east-smash/invite", {"invite_enabled": True})
    rotated = client.post("/api/accounts/clubs/east-smash/invite/rotate")
    assert rotated.status_code == 200
    new_token = rotated.json()["invite_token"]
    assert new_token != old_token
    assert client.get(f"/api/accounts/invites/{old_token}").status_code == 404
    assert client.get(f"/api/accounts/invites/{new_token}").status_code == 200


@pytest.mark.django_db
def test_seeded_admins_club_grants_club_creator_access_via_invite(client, settings):
    settings.EMAIL_LOGIN_RESEND_COOLDOWN_SECONDS = 0
    mail.outbox.clear()

    # Seeded admins club exists from migrations
    admins_club = Club.objects.get(slug="admins")
    assert admins_club.is_admin_club is True
    assert admins_club.invite_enabled is True
    assert admins_club.invite_token

    # Creating a superuser automatically adds them as an approved owner of admins club
    superadmin = Account.objects.create_superuser(email="root@example.com", password=None)
    assert ClubMembership.objects.filter(
        club=admins_club,
        account=superadmin,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    ).exists()

    # Superadmin can read and rotate the admins club invite link
    client.force_login(superadmin)
    inv_resp = client.get("/api/accounts/clubs/admins/invite")
    assert inv_resp.status_code == 200
    admins_token = inv_resp.json()["invite_token"]

    # Manual join by club code is blocked for the admins club
    regular = Account.objects.create_user(email="regular@example.com", password=None)
    client.force_login(regular)
    manual_admins_join = client.post("/api/accounts/clubs/admins/join")
    assert manual_admins_join.status_code == 403

    # New user signing up with the admins invite gets can_create_clubs=True and can create a club
    client.post("/api/accounts/logout")
    req = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "new-organiser@example.com", "invite_token": admins_token},
    )
    assert req.status_code == 200
    code = re.search(r"\b(\d{6})\b", mail.outbox[0].subject).group(1)

    verify = post_json(
        client,
        "/api/accounts/email/verify",
        {"email": "new-organiser@example.com", "code": code},
    )
    assert verify.status_code == 200
    assert verify.json()["can_create_clubs"] is True
    assert verify.json()["invited_club_slug"] == "admins"

    created_club = post_json(
        client,
        "/api/accounts/clubs",
        {"name": "Organiser Club", "slug": "organiser-club"},
    )
    assert created_club.status_code == 201
    assert created_club.json()["slug"] == "organiser-club"



@pytest.mark.django_db
def test_superuser_created_directly_sees_admins_club(client):
    account = Account.objects.create_superuser(email="root@test.com", password="StrongPassword123!")
    client.force_login(account)
    resp = client.get("/api/accounts/me")
    assert resp.status_code == 200
    items = resp.json()["memberships"]
    admins = [m for m in items if m["club"]["slug"] == "admins"]
    assert admins, items
    assert admins[0]["role"] == "owner"


@pytest.mark.django_db
def test_email_verify_does_not_outer_join_for_update(client):
    """Regression test: PostgreSQL rejects SELECT ... LEFT OUTER JOIN ... FOR UPDATE."""
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    invite_club = Club.objects.create(name="PG Safe Club", slug="pg-safe-club")

    # 1. Magic-link verification
    mail.outbox.clear()
    req = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "magic-pg@example.com", "invite_token": invite_club.invite_token},
    )
    assert req.status_code == 200
    url_match = re.search(
        r"https?://[^\s]+/auth/verify\?token=([A-Za-z0-9_\-%]+)",
        mail.outbox[0].body,
    )
    assert url_match is not None
    token = parse_qs(urlparse(url_match.group(0)).query)["token"][0]

    with CaptureQueriesContext(connection) as magic_queries:
        verify_resp = post_json(client, "/api/accounts/email/verify", {"token": token})
    assert verify_resp.status_code == 200
    assert verify_resp.json()["invited_club_slug"] == "pg-safe-club"
    for q in magic_queries:
        sql = q["sql"].upper()
        if "ACCOUNTS_EMAILLOGINCHALLENGE" in sql and sql.startswith("SELECT"):
            assert "LEFT OUTER JOIN" not in sql, q["sql"]

    # 2. 6-digit code verification
    client.post("/api/accounts/logout")
    mail.outbox.clear()
    req2 = post_json(
        client,
        "/api/accounts/email/request",
        {"email": "code-pg@example.com", "invite_token": invite_club.invite_token},
    )
    assert req2.status_code == 200
    code = re.search(r"\b(\d{6})\b", mail.outbox[0].subject).group(1)

    with CaptureQueriesContext(connection) as code_queries:
        verify_resp2 = post_json(
            client,
            "/api/accounts/email/verify",
            {"email": "code-pg@example.com", "code": code, "invite_token": invite_club.invite_token},
        )
    assert verify_resp2.status_code == 200
    assert verify_resp2.json()["invited_club_slug"] == "pg-safe-club"
    for q in code_queries:
        sql = q["sql"].upper()
        if "ACCOUNTS_EMAILLOGINCHALLENGE" in sql and sql.startswith("SELECT"):
            assert "LEFT OUTER JOIN" not in sql, q["sql"]

