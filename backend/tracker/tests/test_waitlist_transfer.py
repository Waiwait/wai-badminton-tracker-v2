import json

import pytest

from accounts.models import Account, Club, ClubMembership
from tracker.models import Player, PlayerSession, Session, SessionWaitlistEntry


def post_json(client, url: str, data: dict | None = None):
    return client.post(
        url,
        data=json.dumps(data) if data is not None else "",
        content_type="application/json",
    )


def _member(club: Club, email: str, name: str) -> tuple[Account, Player]:
    account = Account.objects.create_user(email=email, password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club,
        account=account,
        role=ClubMembership.Role.MEMBER,
        status=ClubMembership.Status.APPROVED,
    )
    player = Player.objects.create(club=club, name=name, account=account, verified=True)
    return account, player


@pytest.fixture
def setup():
    club = Club.objects.create(
        name="Smash", slug="smash", max_courts=3, session_signups_enabled=True
    )
    session = Session.objects.create(club=club, active=False, max_players=2)
    return club, session


@pytest.mark.django_db
def test_full_session_queues_then_promotes_in_order(client, setup):
    club, session = setup
    a, pa = _member(club, "a@t.com", "Ann")
    b, pb = _member(club, "b@t.com", "Bob")
    c, pc = _member(club, "c@t.com", "Cat")
    d, pd = _member(club, "d@t.com", "Dan")
    url = f"/api/tracker/sessions/{session.uuid}/signup"

    for acct in (a, b):
        client.force_login(acct)
        assert post_json(client, url).status_code == 201

    client.force_login(c)
    resp = post_json(client, url)
    assert resp.status_code == 201
    assert resp.json()["is_signed_up"] is False
    assert resp.json()["viewer_waitlist_position"] == 1

    client.force_login(d)
    assert post_json(client, url).json()["viewer_waitlist_position"] == 2
    assert post_json(client, url).status_code == 409

    # Ann cancels -> Cat (first in queue) gets the spot, Dan moves to #1
    client.force_login(a)
    resp = client.delete(url)
    assert resp.status_code == 200
    assert set(PlayerSession.objects.filter(session=session).values_list("player__name", flat=True)) == {
        "Bob",
        "Cat",
    }
    assert list(
        SessionWaitlistEntry.objects.filter(session=session).values_list("player__name", flat=True)
    ) == ["Dan"]


@pytest.mark.django_db
def test_leave_queue(client, setup):
    club, session = setup
    for i, n in enumerate(("Ann", "Bob")):
        _, p = _member(club, f"{n}@t.com", n)
        PlayerSession.objects.create(session=session, player=p)
    c, pc = _member(club, "c@t.com", "Cat")
    SessionWaitlistEntry.objects.create(session=session, player=pc)
    client.force_login(c)
    resp = client.delete(f"/api/tracker/sessions/{session.uuid}/signup")
    assert resp.status_code == 200
    assert resp.json()["viewer_waitlist_position"] is None
    assert not SessionWaitlistEntry.objects.exists()


@pytest.mark.django_db
def test_transfer_candidates_put_queue_first_and_transfer_works(client, setup):
    club, session = setup
    a, pa = _member(club, "a@t.com", "Ann")
    _, pb = _member(club, "b@t.com", "Bob")
    _, pc = _member(club, "c@t.com", "Cat")
    _, pd = _member(club, "d@t.com", "Dan")
    _, pe = _member(club, "e@t.com", "Eve")
    PlayerSession.objects.create(session=session, player=pa)
    PlayerSession.objects.create(session=session, player=pb)
    SessionWaitlistEntry.objects.create(session=session, player=pe)
    SessionWaitlistEntry.objects.create(session=session, player=pd)

    client.force_login(a)
    resp = client.get(f"/api/tracker/sessions/{session.uuid}/transfer-candidates")
    assert resp.status_code == 200
    assert [x["name"] for x in resp.json()] == ["Eve", "Dan", "Cat"]
    assert [x["waitlist_position"] for x in resp.json()] == [1, 2, None]

    resp = post_json(
        client, f"/api/tracker/sessions/{session.uuid}/transfer", {"to_player_id": pd.id}
    )
    assert resp.status_code == 200
    assert resp.json()["is_signed_up"] is False
    assert PlayerSession.objects.filter(session=session, player=pd).exists()
    assert not PlayerSession.objects.filter(session=session, player=pa).exists()
    assert list(
        SessionWaitlistEntry.objects.filter(session=session).values_list("player__name", flat=True)
    ) == ["Eve"]


@pytest.mark.django_db
def test_transfer_validation(client, setup):
    club, session = setup
    a, pa = _member(club, "a@t.com", "Ann")
    _, pb = _member(club, "b@t.com", "Bob")
    c, pc = _member(club, "c@t.com", "Cat")
    other = Club.objects.create(name="Other", slug="other")
    stranger = Player.objects.create(club=other, name="Zed")
    PlayerSession.objects.create(session=session, player=pa)
    PlayerSession.objects.create(session=session, player=pb)
    url = f"/api/tracker/sessions/{session.uuid}/transfer"

    client.force_login(a)
    assert post_json(client, url, {"to_player_id": pb.id}).status_code == 409
    assert post_json(client, url, {"to_player_id": pa.id}).status_code == 400
    assert post_json(client, url, {"to_player_id": stranger.id}).status_code == 404

    client.force_login(c)
    assert post_json(client, url, {"to_player_id": pa.id}).status_code == 404


@pytest.mark.django_db
def test_raising_capacity_promotes_queue(client, setup):
    club, session = setup
    owner = Account.objects.create_user(email="o@t.com", password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club,
        account=owner,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )
    for n in ("Ann", "Bob"):
        _, p = _member(club, f"{n}@t.com", n)
        PlayerSession.objects.create(session=session, player=p)
    _, pc = _member(club, "c@t.com", "Cat")
    SessionWaitlistEntry.objects.create(session=session, player=pc)

    client.force_login(owner)
    resp = client.patch(
        f"/api/tracker/clubs/smash/sessions/{session.uuid}",
        data=json.dumps({"max_players": 3}),
        content_type="application/json",
    )
    assert resp.status_code == 200
    assert PlayerSession.objects.filter(session=session, player=pc).exists()
    assert not SessionWaitlistEntry.objects.exists()


@pytest.mark.django_db
def test_paid_spot_transfer_persists_credit_for_recipient_not_original_payer(client):
    from decimal import Decimal

    from django.utils import timezone

    from tracker.models import SessionPaymentCredit
    from tracker.monzo import build_payment_reference

    club = Club.objects.create(
        name="PaidClub",
        slug="paid-club",
        max_courts=3,
        session_signups_enabled=True,
        payments_enabled=True,
        monzo_payments_enabled=True,
        monzo_username="paidclub",
    )
    owner = Account.objects.create_user(email="owner@paid.com", password="StrongPassword123!")
    ClubMembership.objects.create(
        club=club,
        account=owner,
        role=ClubMembership.Role.OWNER,
        status=ClubMembership.Status.APPROVED,
    )
    session = Session.objects.create(
        club=club,
        active=False,
        max_players=4,
        price=Decimal("8.00"),
        payments_enabled=True,
    )
    pete_acct, pete = _member(club, "pete@paid.com", "Pete")
    john_acct, john = _member(club, "john@paid.com", "John")

    pete_ref = build_payment_reference(session.id, pete.id, pete.name)
    john_ref = build_payment_reference(session.id, john.id, john.name)
    paid_at = timezone.now()
    PlayerSession.objects.create(
        session=session,
        player=pete,
        paid=True,
        paid_at=paid_at,
        payment_method=PlayerSession.PaymentMethod.MONZO,
        monzo_transaction_id="tx_pete_monzo_1",
        payment_reference=pete_ref,
    )

    # 1. Pete can transfer his spot even though he already paid
    client.force_login(pete_acct)
    resp = post_json(
        client, f"/api/tracker/sessions/{session.uuid}/transfer", {"to_player_id": john.id}
    )
    assert resp.status_code == 200
    assert resp.json()["is_signed_up"] is False

    john_ps = PlayerSession.objects.get(session=session, player=john)
    assert john_ps.paid is True
    assert john_ps.payment_method == PlayerSession.PaymentMethod.MONZO
    assert john_ps.monzo_transaction_id == "tx_pete_monzo_1"
    assert john_ps.payment_reference == john_ref

    credit = SessionPaymentCredit.objects.get(session=session, player=john)
    assert credit.payment_method == PlayerSession.PaymentMethod.MONZO
    assert credit.source_payment_reference == pete_ref
    assert credit.transferred_from_id == pete.id
    assert not SessionPaymentCredit.objects.filter(session=session, player=pete).exists()

    # 2. If John drops out (removed by admin) and rejoins, he is still marked paid via Monzo
    client.force_login(owner)
    del_resp = client.delete(f"/api/tracker/sessions/{session.uuid}/players/{john.id}")
    assert del_resp.status_code == 200
    assert not PlayerSession.objects.filter(session=session, player=john).exists()

    client.force_login(john_acct)
    rejoin_john = post_json(client, f"/api/tracker/sessions/{session.uuid}/signup")
    assert rejoin_john.status_code == 201
    john_ps2 = PlayerSession.objects.get(session=session, player=john)
    assert john_ps2.paid is True
    assert john_ps2.payment_method == PlayerSession.PaymentMethod.MONZO
    assert john_ps2.monzo_transaction_id == "tx_pete_monzo_1"

    # 3. If Pete joins again, Pete is marked unpaid with his own deterministic reference
    client.force_login(pete_acct)
    rejoin_pete = post_json(client, f"/api/tracker/sessions/{session.uuid}/signup")
    assert rejoin_pete.status_code == 201
    pete_ps2 = PlayerSession.objects.get(session=session, player=pete)
    assert pete_ps2.paid is False
    assert pete_ps2.payment_method == ""
    assert pete_ps2.payment_reference == pete_ref

    # 4. If admin explicitly marks John unpaid, his payment credit is cleared
    client.force_login(owner)
    toggle_resp = post_json(
        client, f"/api/tracker/clubs/{club.slug}/payments/{john_ps2.id}/toggle"
    )
    assert toggle_resp.status_code == 200
    assert toggle_resp.json()["paid"] is False
    assert not SessionPaymentCredit.objects.filter(session=session, player=john).exists()

