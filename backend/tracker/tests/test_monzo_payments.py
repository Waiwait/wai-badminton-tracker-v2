import json
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.test import Client
from django.utils import timezone

from accounts.models import Account, Club, ClubMembership
from tracker.models import MonzoWebhookEvent, Player, PlayerSession, Session
from tracker.monzo import (
    PAYMENT_REF_MAX_LENGTH,
    build_payment_reference,
    extract_payment_references,
    parse_deterministic_reference,
)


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
    club = Club.objects.create(name=slug.title(), slug=slug, max_courts=4)
    ClubMembership.objects.create(
        club=club,
        account=owner,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )
    return club, owner


def _setup_linked_member(club: Club, name: str, email: str, gender: str = "F"):
    account = Account.objects.create_user(email=email, password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club,
        account=account,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    player = Player.objects.create(
        club=club,
        account=account,
        verified=True,
        name=name,
        gender=gender,
    )
    return account, player


class _FakeHttpResponse:
    def __init__(self, payload: dict):
        self._body = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


@pytest.mark.django_db
def test_monzo_settings_toggle_validation_and_secret_rotation(client):
    club, owner = _setup_club_with_owner("london-smash", "owner@london.com")
    _, other_owner = _setup_club_with_owner("other-club", "owner@other.com")
    client.force_login(owner)

    # Disabled by default
    initial = client.get("/api/tracker/clubs/london-smash/settings")
    assert initial.status_code == 200
    assert initial.json()["session_signups_enabled"] is False
    assert initial.json()["payments_enabled"] is False
    assert initial.json()["monzo_payments_enabled"] is False
    assert initial.json()["monzo_webhook_url"] is None

    # Cascade validation: cannot enable payments without sign-ups, nor Monzo without payments
    bad_pay = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {"payments_enabled": True},
    )
    assert bad_pay.status_code == 400

    bad_monzo_cascade = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {
            "session_signups_enabled": True,
            "monzo_payments_enabled": True,
            "monzo_username": "LondonSmashClub",
        },
    )
    assert bad_monzo_cascade.status_code == 400

    # Enabling Monzo without a monzo.me username is rejected
    bad = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {
            "session_signups_enabled": True,
            "payments_enabled": True,
            "monzo_payments_enabled": True,
        },
    )
    assert bad.status_code == 400

    # Enabling with a full monzo.me URL normalizes the handle and creates a secret webhook URL
    enabled = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {
            "session_signups_enabled": True,
            "payments_enabled": True,
            "monzo_payments_enabled": True,
            "monzo_username": "https://monzo.me/LondonSmashClub/",
            "default_session_price": "8.50",
        },
    )
    assert enabled.status_code == 200
    data = enabled.json()
    assert data["session_signups_enabled"] is True
    assert data["payments_enabled"] is True
    assert data["monzo_payments_enabled"] is True
    assert data["monzo_username"] == "LondonSmashClub"
    assert data["default_session_price"] == "8.50"
    assert data["monzo_webhook_url"].startswith(
        "http://testserver/api/tracker/clubs/london-smash/webhooks/monzo/"
    )

    old_secret = club.monzo_webhook_secret
    club.refresh_from_db()
    assert club.monzo_webhook_secret
    assert club.monzo_webhook_secret != old_secret
    first_secret = club.monzo_webhook_secret

    # Secret paired with the wrong club slug returns 404
    assert (
        post_json(
            client,
            f"/api/tracker/clubs/other-club/webhooks/monzo/{first_secret}",
            {"type": "transaction.created", "data": {}},
        ).status_code
        == 404
    )

    # Rotate secret invalidates old webhook URL
    rotated = post_json(client, "/api/tracker/clubs/london-smash/monzo/rotate-webhook-secret")
    assert rotated.status_code == 200
    club.refresh_from_db()
    assert club.monzo_webhook_secret != first_secret
    assert (
        post_json(
            client,
            f"/api/tracker/clubs/london-smash/webhooks/monzo/{first_secret}",
            {"type": "transaction.created", "data": {}},
        ).status_code
        == 404
    )

    # Turning off payments cascades off Monzo; turning off sign-ups cascades off both
    turn_off_pay = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {"payments_enabled": False},
    )
    assert turn_off_pay.status_code == 200
    assert turn_off_pay.json()["session_signups_enabled"] is True
    assert turn_off_pay.json()["payments_enabled"] is False
    assert turn_off_pay.json()["monzo_payments_enabled"] is False

    re_enable = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {"payments_enabled": True, "monzo_payments_enabled": True},
    )
    assert re_enable.status_code == 200
    assert re_enable.json()["monzo_payments_enabled"] is True

    turn_off_signups = patch_json(
        client,
        "/api/tracker/clubs/london-smash/settings",
        {"session_signups_enabled": False},
    )
    assert turn_off_signups.status_code == 200
    assert turn_off_signups.json()["session_signups_enabled"] is False
    assert turn_off_signups.json()["payments_enabled"] is False
    assert turn_off_signups.json()["monzo_payments_enabled"] is False

    # Other club admin cannot rotate or view events
    client.force_login(other_owner)
    assert (
        post_json(client, "/api/tracker/clubs/london-smash/monzo/rotate-webhook-secret").status_code
        == 403
    )
    assert client.get("/api/tracker/clubs/london-smash/monzo/events").status_code == 403


@pytest.mark.django_db
def test_session_price_defaults_signup_monzo_link_and_manual_payment_integration(client):
    club, owner = _setup_club_with_owner("smash", "owner@smash.com")
    alice_acc, alice_player = _setup_linked_member(club, "Alice", "alice@smash.com")
    bob_acc, _ = _setup_linked_member(club, "Bob", "bob@smash.com", gender="M")
    future_day = timezone.localdate() + timedelta(days=2)
    next_day = future_day + timedelta(days=1)

    # 1. With sign-ups enabled but payments disabled, session has payments_enabled=False,
    #    no price/viewer_payment, auto-marks players paid=True, and still allows self-cancel
    client.force_login(owner)
    assert (
        patch_json(
            client,
            "/api/tracker/clubs/smash/settings",
            {"session_signups_enabled": True},
        ).status_code
        == 200
    )
    s_disabled = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {"venue": "Main Hall", "session_date": future_day.isoformat(), "active": False},
    )
    assert s_disabled.status_code == 201
    assert s_disabled.json()["price"] is None
    assert s_disabled.json()["payments_enabled"] is False
    assert s_disabled.json()["monzo_payments_enabled"] is False

    client.force_login(alice_acc)
    signup_disabled = post_json(
        client, f"/api/tracker/sessions/{s_disabled.json()['uuid']}/signup"
    )
    assert signup_disabled.status_code == 201
    assert signup_disabled.json()["viewer_payment"] is None
    disabled_ps = PlayerSession.objects.get(
        session__uuid=s_disabled.json()["uuid"], player=alice_player
    )
    assert disabled_ps.paid is True
    assert disabled_ps.pause is True
    # Auto-paid non-payment session still allows self-cancellation
    assert client.delete(f"/api/tracker/sessions/{s_disabled.json()['uuid']}/signup").status_code == 200

    # 2. Enable payments + Monzo payments with default price £8.50
    client.force_login(owner)
    assert (
        patch_json(
            client,
            "/api/tracker/clubs/smash/settings",
            {
                "session_signups_enabled": True,
                "payments_enabled": True,
                "monzo_payments_enabled": True,
                "monzo_username": "smashclub",
                "default_session_price": "8.50",
            },
        ).status_code
        == 200
    )

    # New session without explicit price inherits default £8.50
    s_default = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {"venue": "Hall A", "session_date": future_day.isoformat(), "active": False},
    )
    assert s_default.status_code == 201
    assert s_default.json()["price"] == "8.50"
    assert s_default.json()["payments_enabled"] is True
    session_uuid = s_default.json()["uuid"]

    # Explicit price override (£10.00) and free session (£0.00) both respected
    s_custom = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "Hall B",
            "session_date": next_day.isoformat(),
            "active": False,
            "price": "10.00",
        },
    )
    assert s_custom.status_code == 201
    assert s_custom.json()["price"] == "10.00"

    s_free = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {
            "venue": "Hall C",
            "session_date": next_day.isoformat(),
            "active": False,
            "price": "0.00",
        },
    )
    assert s_free.status_code == 201
    assert s_free.json()["price"] == "0.00"

    # 3. Alice signs up -> gets clickable monzo.me link & pending payment status
    client.force_login(alice_acc)
    signup_resp = post_json(client, f"/api/tracker/sessions/{session_uuid}/signup")
    assert signup_resp.status_code == 201
    vp = signup_resp.json()["viewer_payment"]
    assert vp is not None
    assert vp["status"] == "pending"
    assert vp["amount"] == "8.50"
    assert vp["currency"] == "GBP"
    assert vp["payment_reference"].startswith("BMT-")
    assert vp["monzo_me_url"] == (
        f"https://monzo.me/smashclub/8.50?d={vp['payment_reference']}"
    )
    ps_id = vp["player_session_id"]

    # Bob signs up too -> Alice does NOT see Bob's paid status on roster, only admin does
    client.force_login(bob_acc)
    post_json(client, f"/api/tracker/sessions/{session_uuid}/signup")
    bob_sessions = client.get("/api/tracker/clubs/smash/sessions?scope=upcoming").json()["items"]
    target_for_bob = next(s for s in bob_sessions if s["uuid"] == session_uuid)
    assert all(p["paid"] is None for p in target_for_bob["signed_up_players"])

    # 4. Signed-up players appear in the Payments page even before playing any games
    client.force_login(owner)
    report = client.get(
        f"/api/tracker/clubs/smash/payments?year={future_day.year}&month={future_day.month}"
    ).json()
    player_names = {p["name"] for p in report["players"]}
    assert {"Alice", "Bob"}.issubset(player_names)
    alice_row = next(p for p in report["players"] if p["name"] == "Alice")
    alice_cell = next(c for c in alice_row["cells"] if c["player_session_id"] == ps_id)
    assert alice_cell["paid"] is False
    assert alice_cell["payment_reference"] == vp["payment_reference"]

    # 5. Admin marks Alice as paid via existing payment toggle -> Alice sees paid & no link!
    toggled = client.post(f"/api/tracker/clubs/smash/payments/{ps_id}/toggle")
    assert toggled.status_code == 200
    assert toggled.json()["paid"] is True
    assert toggled.json()["payment_method"] == "manual"
    assert toggled.json()["paid_at"] is not None

    client.force_login(alice_acc)
    alice_sessions = client.get("/api/tracker/clubs/smash/sessions?scope=upcoming").json()["items"]
    alice_s = next(s for s in alice_sessions if s["uuid"] == session_uuid)
    assert alice_s["viewer_payment"]["status"] == "paid"
    assert alice_s["viewer_payment"]["monzo_me_url"] is None
    assert alice_s["viewer_payment"]["payment_method"] == "manual"

    # Live session state also shows paid with no monzo_me_url
    state = client.get(f"/api/tracker/sessions/{session_uuid}/state").json()
    assert state["session"]["viewer_payment"]["status"] == "paid"
    assert state["session"]["viewer_payment"]["monzo_me_url"] is None

    # Paid member cannot self-cancel sign-up (protects payment record)
    cancel_paid = client.delete(f"/api/tracker/sessions/{session_uuid}/signup")
    assert cancel_paid.status_code == 409

    # 6. If admin unmarks Alice back to unpaid, she sees pending + monzo.me link again
    client.force_login(owner)
    untoggled = client.post(f"/api/tracker/clubs/smash/payments/{ps_id}/toggle")
    assert untoggled.status_code == 200
    assert untoggled.json()["paid"] is False

    client.force_login(alice_acc)
    state_after = client.get(f"/api/tracker/sessions/{session_uuid}/state").json()
    assert state_after["session"]["viewer_payment"]["status"] == "pending"
    assert state_after["session"]["viewer_payment"]["monzo_me_url"] == vp["monzo_me_url"]
    assert alice_player.id > 0


@pytest.mark.django_db
def test_central_monzo_webhook_matching_idempotency_csrf_and_isolation(client):
    club_a, owner_a = _setup_club_with_owner("club-a", "a@club.com")
    club_b, owner_b = _setup_club_with_owner("club-b", "b@club.com")
    alice_acc, _ = _setup_linked_member(club_a, "Alice", "alice@club.com")
    bob_acc, _ = _setup_linked_member(club_a, "Bob", "bob@club.com", gender="M")

    # Configure both clubs with Monzo payments
    client.force_login(owner_a)
    patch_json(
        client,
        "/api/tracker/clubs/club-a/settings",
        {
            "session_signups_enabled": True,
            "payments_enabled": True,
            "monzo_payments_enabled": True,
            "monzo_username": "cluba",
            "default_session_price": "7.50",
            "monzo_account_id": "acc_000011112222",
        },
    )
    future_day = timezone.localdate() + timedelta(days=2)
    session_resp = post_json(
        client,
        "/api/tracker/clubs/club-a/sessions",
        {"venue": "Main Hall", "session_date": future_day.isoformat(), "active": False},
    )
    session_uuid = session_resp.json()["uuid"]

    client.force_login(owner_b)
    patch_json(
        client,
        "/api/tracker/clubs/club-b/settings",
        {
            "session_signups_enabled": True,
            "payments_enabled": True,
            "monzo_payments_enabled": True,
            "monzo_username": "clubb",
            "default_session_price": "7.50",
        },
    )

    club_a.refresh_from_db()
    club_b.refresh_from_db()
    webhook_url_a = f"/api/tracker/clubs/club-a/webhooks/monzo/{club_a.monzo_webhook_secret}"
    webhook_url_b = f"/api/tracker/clubs/club-b/webhooks/monzo/{club_b.monzo_webhook_secret}"

    # Alice & Bob sign up in Club A
    client.force_login(alice_acc)
    alice_ref = post_json(client, f"/api/tracker/sessions/{session_uuid}/signup").json()[
        "viewer_payment"
    ]["payment_reference"]
    client.force_login(bob_acc)
    bob_ref = post_json(client, f"/api/tracker/sessions/{session_uuid}/signup").json()[
        "viewer_payment"
    ]["payment_reference"]

    # Use a CSRF-enforcing anonymous client (like Monzo's server POSTing without cookies/CSRF)
    monzo_client = Client(enforce_csrf_checks=True)

    # 1. Cross-club isolation: Club A's ref sent to Club B's webhook must NOT mark Alice paid
    cross = post_json(
        monzo_client,
        webhook_url_b,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_cross_001",
                "account_id": "acc_000099998888",
                "amount": 750,
                "currency": "GBP",
                "notes": alice_ref,
            },
        },
    )
    assert cross.status_code == 200
    assert cross.json()["status"] == "unmatched"
    assert PlayerSession.objects.get(payment_reference=alice_ref).paid is False

    # 2. Wrong account_id for Club A is ignored
    wrong_acc = post_json(
        monzo_client,
        webhook_url_a,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_wrong_acc",
                "account_id": "acc_000099999999",
                "amount": 750,
                "currency": "GBP",
                "notes": alice_ref,
            },
        },
    )
    assert wrong_acc.status_code == 200
    assert wrong_acc.json()["status"] == "ignored"
    assert PlayerSession.objects.get(payment_reference=alice_ref).paid is False

    # 3. Outgoing negative transaction is ignored
    outgoing = post_json(
        monzo_client,
        webhook_url_a,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_outgoing",
                "account_id": "acc_000011112222",
                "amount": -750,
                "currency": "GBP",
                "notes": alice_ref,
            },
        },
    )
    assert outgoing.status_code == 200
    assert outgoing.json()["status"] == "ignored"

    # 4. Wrong amount (£7.00 instead of £7.50) logs amount_mismatch and leaves Alice pending
    mismatch = post_json(
        monzo_client,
        webhook_url_a,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_wrong_amount",
                "account_id": "acc_000011112222",
                "amount": 700,
                "currency": "GBP",
                "notes": alice_ref,
            },
        },
    )
    assert mismatch.status_code == 200
    assert mismatch.json()["status"] == "amount_mismatch"
    assert PlayerSession.objects.get(payment_reference=alice_ref).paid is False

    # 5a. Preliminary transaction.created without notes yet logs unmatched...
    prelim = post_json(
        monzo_client,
        webhook_url_a,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_alice_paid",
                "account_id": "acc_000011112222",
                "amount": 750,
                "currency": "GBP",
                "notes": "",
                "description": "monzo.me payment from Alice",
            },
        },
    )
    assert prelim.status_code == 200
    assert prelim.json()["status"] == "unmatched"
    assert PlayerSession.objects.get(payment_reference=alice_ref).paid is False

    # 5b. Follow-up transaction.updated with same tx_id carrying ref in custom metadata key matches!
    matched = post_json(
        monzo_client,
        webhook_url_a,
        {
            "type": "transaction.updated",
            "data": {
                "id": "tx_alice_paid",
                "account_id": "acc_000011112222",
                "amount": 750,
                "currency": "GBP",
                "notes": "",
                "description": "monzo.me payment from Alice",
                "metadata": {
                    "p2p_initiator": "monzo_me",
                    "monzo_me_message": alice_ref,
                },
            },
        },
    )
    assert matched.status_code == 200
    assert matched.json()["status"] == "matched"
    assert matched.json()["duplicate"] is False

    ps_alice = PlayerSession.objects.get(payment_reference=alice_ref)
    assert ps_alice.paid is True
    assert ps_alice.payment_method == PlayerSession.PaymentMethod.MONZO
    assert ps_alice.monzo_transaction_id == "tx_alice_paid"
    assert ps_alice.paid_at is not None

    # 6. Duplicate webhook delivery with same already-matched transaction ID is idempotent
    dup = post_json(
        monzo_client,
        webhook_url_a,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_alice_paid",
                "account_id": "acc_000011112222",
                "amount": 750,
                "currency": "GBP",
                "notes": alice_ref,
            },
        },
    )
    assert dup.status_code == 200
    assert dup.json()["duplicate"] is True
    assert dup.json()["status"] == "matched"

    # 7. Reference with stripped hyphen & lowercase in description still matches Bob!
    bob_stripped = bob_ref.replace("-", "").lower()
    matched_bob = post_json(
        monzo_client,
        webhook_url_a,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_bob_paid",
                "account_id": "acc_000011112222",
                "amount": 750,
                "currency": "GBP",
                "description": f"Faster Payment ref {bob_stripped}",
                "notes": "",
            },
        },
    )
    assert matched_bob.status_code == 200
    assert matched_bob.json()["status"] == "matched"
    assert PlayerSession.objects.get(payment_reference=bob_ref).paid is True

    # 8. Admin can view recent webhook events and payments report reflects Monzo method
    client.force_login(owner_a)
    events = client.get("/api/tracker/clubs/club-a/monzo/events").json()
    assert len(events) >= 4
    assert any(
        ev["status"] == "matched"
        and ev["matched_player_name"] == "Alice"
        and ev["monzo_account_id"] == "acc_000011112222"
        for ev in events
    )
    assert any(ev["status"] == "amount_mismatch" for ev in events)

    club_a.refresh_from_db()
    assert club_a.monzo_last_webhook_at is not None

    report = client.get(
        f"/api/tracker/clubs/club-a/payments?year={future_day.year}&month={future_day.month}"
    ).json()
    alice_row = next(p for p in report["players"] if p["name"] == "Alice")
    assert alice_row["unpaid_sessions"] == 0
    assert alice_row["cells"][0]["payment_method"] == "monzo"
    assert MonzoWebhookEvent.objects.filter(club=club_a).count() >= 4


@pytest.mark.django_db
def test_monzo_developer_api_webhook_registration_and_disconnect(client):
    club, owner = _setup_club_with_owner("smash", "owner@smash.com")
    client.force_login(owner)
    assert (
        patch_json(
            client,
            "/api/tracker/clubs/smash/settings",
            {
                "session_signups_enabled": True,
                "payments_enabled": True,
                "monzo_payments_enabled": True,
                "monzo_username": "smashclub",
            },
        ).status_code
        == 200
    )
    club.refresh_from_db()
    expected_url = (
        f"http://testserver/api/tracker/clubs/smash/webhooks/monzo/{club.monzo_webhook_secret}"
    )

    calls: list[tuple[str, str, bytes | None]] = []

    def fake_urlopen(req, timeout=12):
        calls.append((req.get_method(), req.full_url, req.data))
        if req.full_url.endswith("/accounts"):
            return _FakeHttpResponse(
                {
                    "accounts": [
                        {"id": "acc_000012345678", "description": "Club Account", "closed": False}
                    ]
                }
            )
        if req.get_method() == "GET" and "/webhooks?" in req.full_url:
            return _FakeHttpResponse({"webhooks": []})
        if req.get_method() == "POST" and req.full_url.endswith("/webhooks"):
            return _FakeHttpResponse(
                {
                    "webhook": {
                        "id": "webhook_0000abc123",
                        "account_id": "acc_000012345678",
                        "url": expected_url,
                    }
                }
            )
        if req.get_method() == "DELETE" and "/webhooks/webhook_0000abc123" in req.full_url:
            return _FakeHttpResponse({})
        raise AssertionError(f"Unexpected URL: {req.get_method()} {req.full_url}")

    with patch("tracker.monzo.urllib_request.urlopen", side_effect=fake_urlopen):
        reg = post_json(
            client,
            "/api/tracker/clubs/smash/monzo/register-webhook",
            {"access_token": "secret-ephemeral-token"},
        )
        assert reg.status_code == 200
        assert reg.json() == {
            "webhook_id": "webhook_0000abc123",
            "account_id": "acc_000012345678",
            "webhook_url": expected_url,
            "already_registered": False,
        }

        club.refresh_from_db()
        assert club.monzo_account_id == "acc_000012345678"
        assert club.monzo_webhook_id == "webhook_0000abc123"

        # Disconnect deletes webhook on Monzo and rotates secret
        old_secret = club.monzo_webhook_secret
        disc = post_json(
            client,
            "/api/tracker/clubs/smash/monzo/disconnect-webhook",
            {"access_token": "secret-ephemeral-token", "rotate_secret": True},
        )
        assert disc.status_code == 200
        assert disc.json()["monzo_webhook_id"] == ""
        assert disc.json()["monzo_account_id"] == ""

        club.refresh_from_db()
        assert club.monzo_webhook_secret != old_secret
        assert any(method == "DELETE" for method, _, _ in calls)


@pytest.mark.django_db
def test_monzo_register_webhook_requires_account_id_when_multiple_accounts(client):
    _, owner = _setup_club_with_owner("smash", "owner@smash.com")
    client.force_login(owner)
    assert (
        patch_json(
            client,
            "/api/tracker/clubs/smash/settings",
            {
                "session_signups_enabled": True,
                "payments_enabled": True,
                "monzo_payments_enabled": True,
                "monzo_username": "smashclub",
            },
        ).status_code
        == 200
    )

    def fake_urlopen(req, timeout=12):
        assert req.full_url.endswith("/accounts")
        return _FakeHttpResponse(
            {
                "accounts": [
                    {"id": "acc_000011111111", "description": "Personal", "closed": False},
                    {"id": "acc_000022222222", "description": "Joint", "closed": False},
                ]
            }
        )

    with patch("tracker.monzo.urllib_request.urlopen", side_effect=fake_urlopen):
        resp = post_json(
            client,
            "/api/tracker/clubs/smash/monzo/register-webhook",
            {"access_token": "token-with-two-accounts"},
        )
        assert resp.status_code == 400
        assert "acc_000011111111" in resp.json()["detail"]
        assert "acc_000022222222" in resp.json()["detail"]


def test_build_and_extract_deterministic_payment_references():
    # Basic format and 18-char Faster Payments cap
    assert build_payment_reference(12, 45, "Alice") == "BMT-S12P45-ALICE"
    long_ref = build_payment_reference(12, 45, "Christopher Smith")
    assert long_ref == "BMT-S12P45-CHRISTO"
    assert len(long_ref) == PAYMENT_REF_MAX_LENGTH

    # Accented letters, hyphens, spaces, and digits in player name
    assert build_payment_reference(7, 8, "José García") == "BMT-S7P8-JOSEGARCI"
    assert build_payment_reference(12, 45, "Wei-Lin 2") == "BMT-S12P45-WEILIN"

    # Non-ASCII-only name or huge IDs omit the name hint cleanly
    assert build_payment_reference(12, 45, "王伟") == "BMT-S12P45"
    assert build_payment_reference(123456, 789012, "Alice") == "BMT-S123456P789012"

    # Extraction normalizes deterministic variants (case, stripped hyphens, extra prose)
    assert extract_payment_references("BMT-S12P45-ALICE") == ["BMT-S12P45-ALICE"]
    assert extract_payment_references("Faster Payment ref bmts12p45alice") == ["BMT-S12P45-ALICE"]
    assert extract_payment_references("Paid BMT-S12-P45 thanks") == ["BMT-S12P45"]
    assert extract_payment_references("BMT S12P45 ALICE") == ["BMT-S12P45"]
    assert extract_payment_references("Legacy ref bmt7k4m9p") == ["BMT-7K4M9P"]
    assert extract_payment_references("BMT-S0P1-ALICE BMT-S99999999999999P1") == []

    # Parsing deterministic references returns (session_id, player_id) or None
    assert parse_deterministic_reference("BMT-S12P45-ALICE") == (12, 45)
    assert parse_deterministic_reference("BMT-S12P45") == (12, 45)
    assert parse_deterministic_reference("BMT-7K4M9P") is None


@pytest.mark.django_db
def test_deterministic_reference_persists_across_resignup_and_matches_variants_and_legacy(client):
    club, owner = _setup_club_with_owner("smash", "owner@smash.com")
    alice_acc, alice_player = _setup_linked_member(club, "Alice", "alice@smash.com")
    bob_acc, bob_player = _setup_linked_member(club, "Bob", "bob@smash.com", gender="M")
    charlie_acc, charlie_player = _setup_linked_member(
        club, "Charlie", "charlie@smash.com", gender="M"
    )

    client.force_login(owner)
    assert (
        patch_json(
            client,
            "/api/tracker/clubs/smash/settings",
            {
                "session_signups_enabled": True,
                "payments_enabled": True,
                "monzo_payments_enabled": True,
                "monzo_username": "smashclub",
                "default_session_price": "8.00",
            },
        ).status_code
        == 200
    )
    future_day = timezone.localdate() + timedelta(days=3)
    session_resp = post_json(
        client,
        "/api/tracker/clubs/smash/sessions",
        {"venue": "Main Hall", "session_date": future_day.isoformat(), "active": False},
    )
    session_uuid = session_resp.json()["uuid"]
    session = Session.objects.get(uuid=session_uuid)

    # 1. Alice gets exact deterministic ref, and gets the exact same ref after cancel + re-signup
    client.force_login(alice_acc)
    first_ref = post_json(client, f"/api/tracker/sessions/{session_uuid}/signup").json()[
        "viewer_payment"
    ]["payment_reference"]
    expected_alice_ref = f"BMT-S{session.id}P{alice_player.id}-ALICE"
    assert first_ref == expected_alice_ref

    assert client.delete(f"/api/tracker/sessions/{session_uuid}/signup").status_code == 200
    second_ref = post_json(client, f"/api/tracker/sessions/{session_uuid}/signup").json()[
        "viewer_payment"
    ]["payment_reference"]
    assert second_ref == expected_alice_ref

    # 2. Bob and Charlie sign up; simulate Charlie having a legacy random BMT-XXXXXX reference
    client.force_login(bob_acc)
    bob_ref = post_json(client, f"/api/tracker/sessions/{session_uuid}/signup").json()[
        "viewer_payment"
    ]["payment_reference"]
    assert bob_ref == f"BMT-S{session.id}P{bob_player.id}-BOB"

    client.force_login(charlie_acc)
    post_json(client, f"/api/tracker/sessions/{session_uuid}/signup")
    charlie_ps = PlayerSession.objects.get(session=session, player=charlie_player)
    charlie_ps.payment_reference = "BMT-7K4M9P"
    charlie_ps.save(update_fields=["payment_reference"])

    club.refresh_from_db()
    webhook_url = f"/api/tracker/clubs/smash/webhooks/monzo/{club.monzo_webhook_secret}"
    monzo_client = Client(enforce_csrf_checks=True)

    # 3. Deterministic ID-only / truncated name hint still matches Alice
    alice_wh = post_json(
        monzo_client,
        webhook_url,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_alice_id_only",
                "amount": 800,
                "currency": "GBP",
                "notes": f"BMT-S{session.id}P{alice_player.id}",
            },
        },
    )
    assert alice_wh.status_code == 200
    assert alice_wh.json()["status"] == "matched"
    assert PlayerSession.objects.get(session=session, player=alice_player).paid is True

    # 4. Renamed/truncated name hint still matches Bob via deterministic (session_id, player_id)
    bob_wh = post_json(
        monzo_client,
        webhook_url,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_bob_truncated",
                "amount": 800,
                "currency": "GBP",
                "description": f"Faster Payment bmts{session.id}p{bob_player.id}robert",
            },
        },
    )
    assert bob_wh.status_code == 200
    assert bob_wh.json()["status"] == "matched"
    assert PlayerSession.objects.get(session=session, player=bob_player).paid is True

    # 5. Legacy random BMT-XXXXXX reference still matches Charlie
    charlie_wh = post_json(
        monzo_client,
        webhook_url,
        {
            "type": "transaction.created",
            "data": {
                "id": "tx_charlie_legacy",
                "amount": 800,
                "currency": "GBP",
                "notes": "bmt7k4m9p",
            },
        },
    )
    assert charlie_wh.status_code == 200
    assert charlie_wh.json()["status"] == "matched"
    assert PlayerSession.objects.get(session=session, player=charlie_player).paid is True

