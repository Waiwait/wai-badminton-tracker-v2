from __future__ import annotations

import hashlib
import io
from pathlib import Path
from typing import TYPE_CHECKING

from PIL import Image, ImageDraw, ImageFont

if TYPE_CHECKING:
    from tracker.models import Session

FONTS_DIR = Path(__file__).resolve().parent / "fonts"
REGULAR_FONT_PATH = FONTS_DIR / "LiberationSans-Regular.ttf"
BOLD_FONT_PATH = FONTS_DIR / "LiberationSans-Bold.ttf"

# Render at 2x resolution and downsample with LANCZOS for crisp antialiased shapes and icons.
OUT_WIDTH = 1200
OUT_HEIGHT = 630
SCALE = 2
W = OUT_WIDTH * SCALE
H = OUT_HEIGHT * SCALE

# App palette (matches frontend/src/index.css & Tailwind slate/sky/amber/brand tokens)
COLOR_CANVAS = (247, 249, 248)  # --color-canvas (#f7f9f8)
COLOR_SURFACE = (255, 255, 255)  # --color-surface (#ffffff)
COLOR_BORDER = (226, 232, 240)  # slate-200 (#e2e8f0)
COLOR_INK = (15, 23, 42)  # slate-900 (#0f172a)
COLOR_SLATE_700 = (51, 65, 85)  # slate-700
COLOR_MUTED = (100, 116, 139)  # slate-500 (#64748b)
COLOR_ICON_MUTED = (148, 163, 184)  # slate-400 (#94a3b8)
COLOR_ROSTER_BG = (248, 250, 252)  # slate-50 (#f8fafc)

COLOR_BRAND_50 = (240, 253, 250)
COLOR_BRAND_200 = (153, 246, 228)
COLOR_BRAND_600 = (13, 148, 136)
COLOR_BRAND_700 = (15, 118, 110)
COLOR_BRAND_800 = (17, 94, 89)

COLOR_SKY_50 = (240, 249, 255)
COLOR_SKY_200 = (186, 230, 253)
COLOR_SKY_700 = (3, 105, 161)

COLOR_AMBER_50 = (255, 251, 235)
COLOR_AMBER_200 = (253, 230, 138)
COLOR_AMBER_800 = (146, 64, 14)

COLOR_SLATE_100 = (241, 245, 249)


def _s(px: float) -> int:
    return round(px * SCALE)


def _load_font(size: int, *, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    font_path = BOLD_FONT_PATH if bold else REGULAR_FONT_PATH
    if font_path.exists():
        return ImageFont.truetype(str(font_path), _s(size))
    return ImageFont.load_default()


def _text_size(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.ImageFont) -> tuple[int, int]:
    bbox = draw.textbbox((0, 0), text, font=font)
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


def _truncate_text(
    draw: ImageDraw.ImageDraw, text: str, font: ImageFont.ImageFont, max_width: int
) -> str:
    if _text_size(draw, text, font)[0] <= max_width:
        return text
    ellipsis = "…"
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if _text_size(draw, text[:mid].rstrip() + ellipsis, font)[0] <= max_width:
            lo = mid
        else:
            hi = mid - 1
    return (text[:lo].rstrip() + ellipsis) if lo > 0 else ellipsis


def _draw_pigeon_mark(draw: ImageDraw.ImageDraw, x: int, y: int, size: int) -> None:
    """Draw the WBT pigeon mark scaled to `size` x `size` at (x, y)."""
    sc = size / 64.0

    def pt(px: float, py: float) -> tuple[float, float]:
        return (x + px * sc, y + py * sc)

    # Dark teal rounded square background
    draw.rounded_rectangle(
        [x, y, x + size, y + size],
        radius=round(14 * sc),
        fill=(11, 42, 42),
    )

    # Tail feathers
    draw.polygon([pt(38, 40), pt(54, 36.5), pt(55.5, 40.5), pt(40, 44)], fill=(20, 184, 166))
    draw.polygon([pt(39, 43), pt(55, 40.5), pt(56, 45), pt(41, 47)], fill=(13, 148, 136))
    draw.polygon([pt(40, 46), pt(55.5, 45.5), pt(56, 49), pt(41, 49.2)], fill=(15, 118, 110))

    # Legs
    leg_w = max(2, round(2.4 * sc))
    draw.line([pt(26, 49), pt(26, 57)], fill=(245, 158, 11), width=leg_w)
    draw.line([pt(24.5, 57.5), pt(29, 57.5)], fill=(245, 158, 11), width=leg_w)
    draw.line([pt(33, 49), pt(33, 57)], fill=(245, 158, 11), width=leg_w)
    draw.line([pt(31.5, 57.5), pt(36, 57.5)], fill=(245, 158, 11), width=leg_w)

    # Body + head
    draw.polygon(
        [
            pt(21.5, 17),
            pt(23, 10),
            pt(29.5, 8),
            pt(35.5, 10.5),
            pt(36.5, 16),
            pt(35, 29),
            pt(48.8, 49),
            pt(25.5, 49),
            pt(17.5, 45.5),
            pt(15.3, 38),
            pt(16.5, 28),
            pt(18, 22),
        ],
        fill=(45, 212, 191),
    )

    # Eye
    cx, cy = pt(28.5, 15)
    r_outer = 4.5 * sc
    r_inner = 2.5 * sc
    draw.ellipse([cx - r_outer, cy - r_outer, cx + r_outer, cy + r_outer], fill=(255, 255, 255))
    draw.ellipse([cx - r_inner, cy - r_inner, cx + r_inner, cy + r_inner], fill=(11, 42, 42))

    # Beak
    draw.polygon([pt(22.5, 14.5), pt(16.3, 17.2), pt(22.6, 18.2)], fill=(245, 158, 11))


def _draw_map_pin(
    draw: ImageDraw.ImageDraw, x: int, y: int, size: int, color: tuple[int, int, int]
) -> None:
    sw = max(2, round(size * 0.1))
    cx = x + size * 0.5
    top_r = size * 0.34
    cy = y + size * 0.38
    # Outer teardrop approximation: arc + bottom triangle
    draw.ellipse(
        [cx - top_r, cy - top_r, cx + top_r, cy + top_r],
        outline=color,
        width=sw,
    )
    draw.polygon(
        [
            (cx - top_r * 0.82, cy + top_r * 0.48),
            (cx, y + size * 0.94),
            (cx + top_r * 0.82, cy + top_r * 0.48),
        ],
        fill=COLOR_SURFACE,
    )
    draw.line(
        [(cx - top_r * 0.82, cy + top_r * 0.5), (cx, y + size * 0.94)],
        fill=color,
        width=sw,
    )
    draw.line(
        [(cx + top_r * 0.82, cy + top_r * 0.5), (cx, y + size * 0.94)],
        fill=color,
        width=sw,
    )
    # Inner dot
    inner_r = size * 0.12
    draw.ellipse(
        [cx - inner_r, cy - inner_r, cx + inner_r, cy + inner_r],
        outline=color,
        width=sw,
    )


def _draw_calendar(
    draw: ImageDraw.ImageDraw, x: int, y: int, size: int, color: tuple[int, int, int]
) -> None:
    sw = max(2, round(size * 0.095))
    pad = size * 0.1
    top = y + size * 0.2
    draw.rounded_rectangle(
        [x + pad, top, x + size - pad, y + size - pad],
        radius=round(size * 0.14),
        outline=color,
        width=sw,
    )
    draw.line(
        [(x + pad, y + size * 0.44), (x + size - pad, y + size * 0.44)],
        fill=color,
        width=sw,
    )
    draw.line(
        [(x + size * 0.33, y + size * 0.08), (x + size * 0.33, y + size * 0.28)],
        fill=color,
        width=sw,
    )
    draw.line(
        [(x + size * 0.67, y + size * 0.08), (x + size * 0.67, y + size * 0.28)],
        fill=color,
        width=sw,
    )


def _draw_clock(
    draw: ImageDraw.ImageDraw, x: int, y: int, size: int, color: tuple[int, int, int]
) -> None:
    sw = max(2, round(size * 0.095))
    pad = size * 0.1
    draw.ellipse([x + pad, y + pad, x + size - pad, y + size - pad], outline=color, width=sw)
    cx, cy = x + size * 0.5, y + size * 0.5
    draw.line([(cx, cy - size * 0.22), (cx, cy)], fill=color, width=sw)
    draw.line([(cx, cy), (cx + size * 0.17, cy + size * 0.1)], fill=color, width=sw)


def _draw_grid(
    draw: ImageDraw.ImageDraw, x: int, y: int, size: int, color: tuple[int, int, int]
) -> None:
    sw = max(2, round(size * 0.09))
    gap = size * 0.1
    pad = size * 0.1
    cell = (size - 2 * pad - gap) / 2
    r = round(size * 0.08)
    for row in range(2):
        for col in range(2):
            x0 = x + pad + col * (cell + gap)
            y0 = y + pad + row * (cell + gap)
            draw.rounded_rectangle([x0, y0, x0 + cell, y0 + cell], radius=r, outline=color, width=sw)


def _draw_users(
    draw: ImageDraw.ImageDraw, x: int, y: int, size: int, color: tuple[int, int, int]
) -> None:
    sw = max(2, round(size * 0.095))
    # Primary head
    hx, hy, hr = x + size * 0.38, y + size * 0.3, size * 0.16
    draw.ellipse([hx - hr, hy - hr, hx + hr, hy + hr], outline=color, width=sw)
    # Primary shoulders arc
    draw.arc(
        [x + size * 0.1, y + size * 0.56, x + size * 0.66, y + size * 1.05],
        start=180,
        end=360,
        fill=color,
        width=sw,
    )
    # Secondary head
    hx2, hy2, hr2 = x + size * 0.68, y + size * 0.34, size * 0.12
    draw.ellipse([hx2 - hr2, hy2 - hr2, hx2 + hr2, hy2 + hr2], outline=color, width=sw)
    draw.arc(
        [x + size * 0.52, y + size * 0.58, x + size * 0.9, y + size * 0.98],
        start=210,
        end=355,
        fill=color,
        width=sw,
    )


def _draw_badge(
    draw: ImageDraw.ImageDraw,
    x: int,
    y: int,
    text: str,
    *,
    bg: tuple[int, int, int],
    border: tuple[int, int, int],
    fg: tuple[int, int, int],
    font: ImageFont.ImageFont,
) -> int:
    tw, th = _text_size(draw, text, font)
    pad_x = _s(18)
    pill_h = _s(40)
    pill_w = tw + pad_x * 2
    draw.rounded_rectangle(
        [x, y, x + pill_w, y + pill_h],
        radius=pill_h // 2,
        fill=bg,
        outline=border,
        width=_s(1.5),
    )
    tx = x + pad_x
    ty = y + (pill_h - th) // 2 - _s(2)
    draw.text((tx, ty), text, fill=fg, font=font)
    return pill_w


def session_og_image_version(session: Session) -> str:
    """Short deterministic cache-buster hash of the card's displayed fields."""
    from .og import _session_status

    payload = "|".join(
        [
            session.club.name.strip(),
            session.venue.strip(),
            session.date.isoformat(),
            session.start_time.isoformat() if session.start_time else "",
            str(session.duration_minutes or 120),
            str(session.court_count or ""),
            str(session.max_players or ""),
            f"{session.price:.2f}" if session.price is not None else "",
            _session_status(session),
            "1" if session.club.session_signups_enabled else "0",
            "1" if session.signup_open else "0",
        ]
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:10]


def render_session_card_png(session: Session) -> bytes:
    """Render a 1200x630 PNG styled like the SessionsPage session card."""
    from .og import _format_session_time_range, _session_status

    img = Image.new("RGB", (W, H), COLOR_CANVAS)
    draw = ImageDraw.Draw(img)

    status = _session_status(session)
    club_name = session.club.name.strip() or "WBT"
    venue = session.venue.strip() or "Main Hall"
    date_str = f"{session.date:%a} {session.date.day} {session.date:%b} {session.date.year}"
    time_str = _format_session_time_range(session)
    price_str = f"£{session.price:.2f}" if session.price is not None and session.price > 0 else None
    signups_enabled = bool(session.club.session_signups_enabled)

    # Fonts
    f_club = _load_font(24, bold=True)
    f_brand_tag = _load_font(18, bold=False)
    f_badge = _load_font(18, bold=True)
    f_venue = _load_font(42, bold=True)
    f_meta = _load_font(23, bold=False)
    f_cta = _load_font(22, bold=True)
    f_roster = _load_font(24, bold=True)
    f_roster_cta = _load_font(20, bold=True)

    # ---- Top subtle club brand bar ----
    margin_x = _s(56)
    header_y = _s(38)
    logo_size = _s(42)
    _draw_pigeon_mark(draw, margin_x, header_y, logo_size)

    club_display = _truncate_text(draw, club_name, f_club, W - margin_x * 2 - logo_size - _s(180))
    _, club_h = _text_size(draw, club_display, f_club)
    draw.text(
        (margin_x + logo_size + _s(14), header_y + (logo_size - club_h) // 2 - _s(2)),
        club_display,
        fill=COLOR_INK,
        font=f_club,
    )

    tag_text = "Sessions"
    tag_w, tag_h = _text_size(draw, tag_text, f_brand_tag)
    draw.text(
        (W - margin_x - tag_w, header_y + (logo_size - tag_h) // 2 - _s(1)),
        tag_text,
        fill=COLOR_MUTED,
        font=f_brand_tag,
    )

    # ---- Main Session Card ----
    card_x0 = margin_x
    card_y0 = _s(104)
    card_x1 = W - margin_x
    card_y1 = H - _s(48)
    card_r = _s(26)

    # Subtle elevation shadow
    draw.rounded_rectangle(
        [card_x0, card_y0 + _s(6), card_x1, card_y1 + _s(6)],
        radius=card_r,
        fill=(232, 237, 235),
    )
    # White card surface + crisp slate-200 border
    draw.rounded_rectangle(
        [card_x0, card_y0, card_x1, card_y1],
        radius=card_r,
        fill=COLOR_SURFACE,
        outline=COLOR_BORDER,
        width=_s(2),
    )

    pad_x = _s(46)
    pad_y = _s(42)
    inner_x = card_x0 + pad_x
    inner_right = card_x1 - pad_x
    cur_y = card_y0 + pad_y

    # ---- Row 1: Pill Badges (left) + Primary CTA Button (right) ----
    if status == "past":
        cta_label = "View summary"
    elif signups_enabled and session.signup_open:
        cta_label = "Sign up"
    elif status == "live":
        cta_label = "Open Live Board"
    else:
        cta_label = "View session"

    cta_tw, cta_th = _text_size(draw, cta_label, f_cta)
    cta_pad_x = _s(28)
    cta_h = _s(54)
    cta_w = cta_tw + cta_pad_x * 2
    cta_x0 = inner_right - cta_w
    cta_y0 = cur_y
    draw.rounded_rectangle(
        [cta_x0, cta_y0, cta_x0 + cta_w, cta_y0 + cta_h],
        radius=_s(14),
        fill=COLOR_BRAND_700,
    )
    draw.text(
        (cta_x0 + cta_pad_x, cta_y0 + (cta_h - cta_th) // 2 - _s(2)),
        cta_label,
        fill=COLOR_SURFACE,
        font=f_cta,
    )

    # Badges on left
    bx = inner_x
    by = cur_y + _s(6)
    badge_gap = _s(12)

    if status == "live":
        bw = _draw_badge(
            draw,
            bx,
            by,
            "Active Session",
            bg=COLOR_BRAND_50,
            border=COLOR_BRAND_200,
            fg=COLOR_BRAND_800,
            font=f_badge,
        )
    elif status == "upcoming":
        bw = _draw_badge(
            draw,
            bx,
            by,
            "Upcoming",
            bg=COLOR_SKY_50,
            border=COLOR_SKY_200,
            fg=COLOR_SKY_700,
            font=f_badge,
        )
    else:
        bw = _draw_badge(
            draw,
            bx,
            by,
            "Past",
            bg=COLOR_SLATE_100,
            border=COLOR_BORDER,
            fg=COLOR_SLATE_700,
            font=f_badge,
        )
    bx += bw + badge_gap

    if price_str:
        bw = _draw_badge(
            draw,
            bx,
            by,
            price_str,
            bg=COLOR_SLATE_100,
            border=COLOR_BORDER,
            fg=COLOR_SLATE_700,
            font=f_badge,
        )
        bx += bw + badge_gap

    if status != "past" and signups_enabled:
        if session.signup_open:
            _draw_badge(
                draw,
                bx,
                by,
                "Sign-ups open",
                bg=COLOR_SLATE_100,
                border=COLOR_BORDER,
                fg=COLOR_SLATE_700,
                font=f_badge,
            )
        else:
            _draw_badge(
                draw,
                bx,
                by,
                "Sign-ups closed",
                bg=COLOR_AMBER_50,
                border=COLOR_AMBER_200,
                fg=COLOR_AMBER_800,
                font=f_badge,
            )

    # ---- Row 2: Venue Heading with MapPin icon ----
    cur_y += _s(88)
    pin_size = _s(42)
    pin_color = COLOR_BRAND_600 if status == "live" else COLOR_ICON_MUTED
    _draw_map_pin(draw, inner_x, cur_y + _s(6), pin_size, pin_color)

    venue_x = inner_x + pin_size + _s(14)
    venue_max_w = inner_right - venue_x
    venue_display = _truncate_text(draw, venue, f_venue, venue_max_w)
    draw.text((venue_x, cur_y), venue_display, fill=COLOR_INK, font=f_venue)

    # ---- Row 3: Metadata Row (Date, Time, Courts) ----
    cur_y += _s(74)
    meta_icon = _s(28)
    meta_gap = _s(36)
    mx = inner_x

    # Date
    _draw_calendar(draw, mx, cur_y + _s(2), meta_icon, COLOR_ICON_MUTED)
    mx += meta_icon + _s(10)
    draw.text((mx, cur_y), date_str, fill=COLOR_MUTED, font=f_meta)
    mx += _text_size(draw, date_str, f_meta)[0] + meta_gap

    # Time range
    if time_str:
        _draw_clock(draw, mx, cur_y + _s(2), meta_icon, COLOR_ICON_MUTED)
        mx += meta_icon + _s(10)
        draw.text((mx, cur_y), time_str, fill=COLOR_MUTED, font=f_meta)
        mx += _text_size(draw, time_str, f_meta)[0] + meta_gap

    # Courts
    if session.court_count is not None:
        courts_str = f"{session.court_count} {'court' if session.court_count == 1 else 'courts'}"
        _draw_grid(draw, mx, cur_y + _s(2), meta_icon, COLOR_ICON_MUTED)
        mx += meta_icon + _s(10)
        draw.text((mx, cur_y), courts_str, fill=COLOR_MUTED, font=f_meta)

    # ---- Row 4: Roster / Capacity Box (matches renderRosterChips) ----
    box_x0 = inner_x
    box_x1 = inner_right
    box_h = _s(88)
    box_y0 = card_y1 - pad_y - box_h
    box_y1 = card_y1 - pad_y

    draw.rounded_rectangle(
        [box_x0, box_y0, box_x1, box_y1],
        radius=_s(18),
        fill=COLOR_ROSTER_BG,
        outline=COLOR_BORDER,
        width=_s(1.5),
    )

    box_pad_x = _s(28)
    users_icon = _s(28)
    row_y = box_y0 + (box_h - users_icon) // 2
    _draw_users(draw, box_x0 + box_pad_x, row_y, users_icon, COLOR_MUTED)

    if session.max_players is not None:
        spot_label = "spot" if session.max_players == 1 else "spots"
        roster_left = f"{session.max_players} {spot_label}"
    elif status == "past":
        roster_left = "Session ended"
    elif signups_enabled:
        roster_left = "Open sign-ups"
    else:
        roster_left = "Live session"

    _, rl_h = _text_size(draw, roster_left, f_roster)
    draw.text(
        (box_x0 + box_pad_x + users_icon + _s(14), box_y0 + (box_h - rl_h) // 2 - _s(2)),
        roster_left,
        fill=COLOR_INK,
        font=f_roster,
    )

    if status == "past":
        roster_right = "View results →"
    elif signups_enabled and session.signup_open:
        roster_right = "Tap to sign up →"
    else:
        roster_right = "View session →"

    rr_w, rr_h = _text_size(draw, roster_right, f_roster_cta)
    draw.text(
        (box_x1 - box_pad_x - rr_w, box_y0 + (box_h - rr_h) // 2 - _s(1)),
        roster_right,
        fill=COLOR_BRAND_700,
        font=f_roster_cta,
    )

    final_img = img.resize((OUT_WIDTH, OUT_HEIGHT), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    final_img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()
