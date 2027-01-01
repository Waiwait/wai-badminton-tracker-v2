import json
import re
import uuid
from datetime import date, time, timedelta
from decimal import Decimal
from urllib import parse as urllib_parse

import pytest
from django.conf import settings as django_settings
from django.core import mail
from django.utils import timezone

from accounts.models import Club
from tracker.models import Session

SAMPLE_INDEX_HTML = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta
      name="description"
      content="Modern badminton club session manager, court tracker, and fair matchmaking platform."
    />
    <title>WBT</title>
  </head>
  <body><div id="root"></div></body>
</html>
"""


def test_session_cookie_age_is_ten_weeks():
    assert django_settings.SESSION_EXPIRE_AT_BROWSER_CLOSE is False
    assert django_settings.SESSION_COOKIE_AGE == 60 * 60 * 24 * 70


@pytest.mark.django_db
def test_session_share_og_tags_upcoming_with_capacity_and_price(client, settings, tmp_path):
    (tmp_path / "index.html").write_text(SAMPLE_INDEX_HTML, encoding="utf-8")
    settings.FRONTEND_DIST_DIR = tmp_path
    settings.APP_BASE_URL = "https://wbt.example"

    club = Club.objects.create(
        name="Smash & Drop",
        slug="smash-drop",
        session_signups_enabled=True,
    )
    future_date = timezone.localdate() + timedelta(days=3)
    session = Session.objects.create(
        club=club,
        date=future_date,
        start_time=time(19, 30),
        duration_minutes=120,
        court_count=4,
        venue='Court "A" <Main>',
        active=False,
        signup_open=True,
        max_players=16,
        price=Decimal("6.00"),
        payments_enabled=True,
    )

    resp = client.get(f"/s/{session.uuid}")
    assert resp.status_code == 200
    body = resp.content.decode("utf-8")

    expected_date = f"{future_date:%a} {future_date.day} {future_date:%b}"
    expected_title = (
        f"Smash &amp; Drop · {expected_date}, 7:30 - 9:30pm — Court &quot;A&quot; &lt;Main&gt;"
    )
    assert f"<title>{expected_title}</title>" in body
    assert f'<meta property="og:title" content="{expected_title}" />' in body
    assert (
        '<meta property="og:description" '
        'content="16 spots · 4 courts · £6.00 · Sign-ups open · Tap to join" />'
    ) in body
    assert f'<meta property="og:url" content="https://wbt.example/s/{session.uuid}" />' in body
    assert '<meta property="og:image" content="https://wbt.example/static/og-share.png" />' in body
    assert '<meta name="twitter:card" content="summary_large_image" />' in body


@pytest.mark.django_db
def test_session_share_og_tags_summary_and_past_and_unknown(client, settings, tmp_path):
    (tmp_path / "index.html").write_text(SAMPLE_INDEX_HTML, encoding="utf-8")
    settings.FRONTEND_DIST_DIR = tmp_path
    settings.APP_BASE_URL = "https://wbt.example"

    club = Club.objects.create(
        name="North Club",
        slug="north-club",
        session_signups_enabled=True,
    )
    past_date = date(2025, 1, 14)
    session = Session.objects.create(
        club=club,
        date=past_date,
        venue="Sports Hall",
        active=False,
        ended_at=timezone.now() - timedelta(days=2),
        max_players=12,
    )

    past_resp = client.get(f"/s/{session.uuid}")
    assert past_resp.status_code == 200
    past_body = past_resp.content.decode("utf-8")
    assert "12 spots · Session ended · View summary &amp; results" in past_body

    summary_resp = client.get(f"/s/{session.uuid}/summary")
    assert summary_resp.status_code == 200
    summary_body = summary_resp.content.decode("utf-8")
    assert "North Club Summary · Tue 14 Jan — Sports Hall" in summary_body
    assert "Match results &amp; leaderboard for North Club (Tue 14 Jan)." in summary_body

    unknown_resp = client.get(f"/s/{uuid.uuid4()}")
    assert unknown_resp.status_code == 200
    unknown_body = unknown_resp.content.decode("utf-8")
    assert "<title>WBT</title>" in unknown_body
    assert 'property="og:title"' not in unknown_body


@pytest.mark.django_db
def test_magic_link_preserves_safe_next_and_strips_unsafe_next(client, settings):
    settings.EMAIL_LOGIN_RESEND_COOLDOWN_SECONDS = 0
    mail.outbox.clear()
    club = Club.objects.create(name="Next Club", slug="next-club")

    target_next = f"/s/{uuid.uuid4()}"
    resp = client.post(
        "/api/accounts/email/request",
        data=json.dumps(
            {
                "email": "player@example.com",
                "invite_token": club.invite_token,
                "next": target_next,
            }
        ),
        content_type="application/json",
    )
    assert resp.status_code == 200
    assert len(mail.outbox) == 1
    match = re.search(r"https?://[^\s]+/auth/verify\?[^\s]+", mail.outbox[0].body)
    assert match is not None
    parsed = urllib_parse.urlparse(match.group(0))
    params = urllib_parse.parse_qs(parsed.query)
    assert params.get("next") == [target_next]

    mail.outbox.clear()
    unsafe_resp = client.post(
        "/api/accounts/email/request",
        data=json.dumps(
            {
                "email": "player@example.com",
                "invite_token": club.invite_token,
                "next": "https://evil.example/phish",
            }
        ),
        content_type="application/json",
    )
    assert unsafe_resp.status_code == 200
    assert len(mail.outbox) == 1
    match = re.search(r"https?://[^\s]+/auth/verify\?[^\s]+", mail.outbox[0].body)
    assert match is not None
    parsed = urllib_parse.urlparse(match.group(0))
    params = urllib_parse.parse_qs(parsed.query)
    assert "next" not in params
