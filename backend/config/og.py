from __future__ import annotations

import html
import re
from dataclasses import dataclass
from uuid import UUID

from django.utils import timezone

from accounts.auth_services import get_app_base_url
from tracker.models import Session

from .og_image import OUT_HEIGHT, OUT_WIDTH, session_og_image_version

SESSION_ROUTE_RE = re.compile(r"^/s/(?P<uuid>[0-9a-fA-F-]{36})(?P<summary>/summary)?/?$")
CLUB_SESSIONS_ROUTE_RE = re.compile(r"^/c/(?P<slug>[^/]+)/sessions/?$")
TITLE_TAG_RE = re.compile(r"<title>.*?</title>", re.IGNORECASE | re.DOTALL)
META_DESCRIPTION_RE = re.compile(
    r'<meta\s+name="description"\s+content="[^"]*"\s*/?>',
    re.IGNORECASE | re.DOTALL,
)

OG_IMAGE_WIDTH = str(OUT_WIDTH)
OG_IMAGE_HEIGHT = str(OUT_HEIGHT)


@dataclass(frozen=True)
class PageMeta:
    title: str
    description: str
    url: str
    image_url: str


def _format_session_date(session: Session) -> str:
    return f"{session.date:%a} {session.date.day} {session.date:%b}"


def _format_clock_12h(total_minutes: int, *, include_period: bool) -> str:
    wrapped = total_minutes % (24 * 60)
    hour_24, minute = divmod(wrapped, 60)
    period = "am" if hour_24 < 12 else "pm"
    hour_12 = hour_24 % 12 or 12
    base = f"{hour_12}:{minute:02d}" if minute else str(hour_12)
    return f"{base}{period}" if include_period else base


def _format_session_time_range(session: Session) -> str:
    if session.start_time is None:
        return ""
    start_minutes = session.start_time.hour * 60 + session.start_time.minute
    duration = session.duration_minutes or 120
    end_minutes = (start_minutes + duration) % (24 * 60)
    start_is_pm = (start_minutes % (24 * 60)) >= 12 * 60
    end_is_pm = end_minutes >= 12 * 60
    start_str = _format_clock_12h(start_minutes, include_period=start_is_pm != end_is_pm)
    end_str = _format_clock_12h(end_minutes, include_period=True)
    return f"{start_str} - {end_str}"


def _session_status(session: Session) -> str:
    if session.active:
        return "live"
    if session.ended_at is None and session.date >= timezone.localdate():
        return "upcoming"
    return "past"


def _resolve_session_for_request(request) -> tuple[Session | None, bool, str | None]:
    """Return (session, is_summary, canonical_path_with_query) for shareable routes."""
    club_match = CLUB_SESSIONS_ROUTE_RE.match(request.path)
    if club_match:
        raw_uuid = (request.GET.get("session") or "").strip()
        if not raw_uuid:
            return None, False, None
        try:
            session_uuid = UUID(raw_uuid)
        except ValueError:
            return None, False, None
        slug = club_match.group("slug")
        session = (
            Session.objects.select_related("club")
            .filter(uuid=session_uuid, club__slug=slug)
            .first()
        )
        if session is None:
            return None, False, None
        return session, False, f"/c/{slug}/sessions?session={session.uuid}"

    session_match = SESSION_ROUTE_RE.match(request.path)
    if session_match:
        try:
            session_uuid = UUID(session_match.group("uuid"))
        except ValueError:
            return None, False, None
        session = Session.objects.select_related("club").filter(uuid=session_uuid).first()
        if session is None:
            return None, False, None
        return session, bool(session_match.group("summary")), request.path

    return None, False, None


def build_session_page_meta(request) -> PageMeta | None:
    session, is_summary, canonical_path = _resolve_session_for_request(request)
    if session is None or canonical_path is None:
        return None

    club_name = session.club.name.strip() or "WBT"
    venue = session.venue.strip()
    date_str = _format_session_date(session)
    time_str = _format_session_time_range(session)

    if is_summary:
        title = f"{club_name} Summary · {date_str}"
        if venue:
            title = f"{title} — {venue}"
        description = f"Match results & leaderboard for {club_name} ({date_str})."
    else:
        date_time = f"{date_str}, {time_str}" if time_str else date_str
        title = f"{club_name} · {date_time}"
        if venue:
            title = f"{title} — {venue}"

        parts: list[str] = []
        if session.max_players is not None:
            spot_label = "spot" if session.max_players == 1 else "spots"
            parts.append(f"{session.max_players} {spot_label}")
        if session.court_count is not None:
            court_label = "court" if session.court_count == 1 else "courts"
            parts.append(f"{session.court_count} {court_label}")
        if session.price is not None and session.price > 0:
            parts.append(f"£{session.price:.2f}")

        status = _session_status(session)
        if status == "past":
            parts.append("Session ended · View summary & results")
        elif session.club.session_signups_enabled:
            if session.signup_open:
                parts.append("Sign-ups open · Tap to join")
            else:
                parts.append("Sign-ups closed")
        else:
            parts.append("Tap to view live session")

        description = " · ".join(parts)

    base_url = get_app_base_url(request).rstrip("/")
    version = session_og_image_version(session)
    image_url = f"{base_url}/og/session/{session.uuid}.png?v={version}"
    page_url = f"{base_url}{canonical_path}"

    return PageMeta(
        title=title,
        description=description,
        url=page_url,
        image_url=image_url,
    )


def inject_meta_tags(html_content: str, meta: PageMeta) -> str:
    esc_title = html.escape(meta.title, quote=True)
    esc_desc = html.escape(meta.description, quote=True)
    esc_url = html.escape(meta.url, quote=True)
    esc_image = html.escape(meta.image_url, quote=True)

    result = TITLE_TAG_RE.sub(lambda _: f"<title>{esc_title}</title>", html_content, count=1)
    result = META_DESCRIPTION_RE.sub(
        lambda _: f'<meta name="description" content="{esc_desc}" />',
        result,
        count=1,
    )

    og_block = "\n".join(
        [
            '    <meta property="og:type" content="website" />',
            '    <meta property="og:site_name" content="WBT" />',
            f'    <meta property="og:title" content="{esc_title}" />',
            f'    <meta property="og:description" content="{esc_desc}" />',
            f'    <meta property="og:url" content="{esc_url}" />',
            f'    <meta property="og:image" content="{esc_image}" />',
            '    <meta property="og:image:type" content="image/png" />',
            f'    <meta property="og:image:width" content="{OG_IMAGE_WIDTH}" />',
            f'    <meta property="og:image:height" content="{OG_IMAGE_HEIGHT}" />',
            '    <meta name="twitter:card" content="summary_large_image" />',
            f'    <meta name="twitter:title" content="{esc_title}" />',
            f'    <meta name="twitter:description" content="{esc_desc}" />',
            f'    <meta name="twitter:image" content="{esc_image}" />',
        ]
    )

    if "</head>" in result:
        return result.replace("</head>", f"{og_block}\n  </head>", 1)
    return f"{og_block}\n{result}"
