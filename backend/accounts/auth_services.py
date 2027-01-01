from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import secrets
import time
from dataclasses import dataclass
from datetime import timedelta
from email.utils import parseaddr
from urllib import error as urllib_error
from urllib import parse as urllib_parse
from urllib import request as urllib_request

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import EmailMultiAlternatives
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.utils import timezone

from .models import Account, Club, ClubMembership, EmailLoginChallenge

logger = logging.getLogger(__name__)

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
BREVO_EMAILS_URL = "https://api.brevo.com/v3/smtp/email"
VALID_GOOGLE_ISSUERS = {"https://accounts.google.com", "accounts.google.com"}


class AuthServiceError(Exception):
    """Domain error with an HTTP status code and user-safe message."""

    def __init__(self, status_code: int, detail: str, error_code: str = "auth_error"):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail
        self.error_code = error_code


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str
    name: str
    email_verified: bool


# ---- Shared helpers ----


def normalize_email(raw_email: str) -> str:
    email = raw_email.strip().lower()
    if not email:
        raise AuthServiceError(400, "Email address is required.", "invalid_email")
    try:
        validate_email(email)
    except DjangoValidationError as exc:
        raise AuthServiceError(400, "Please enter a valid email address.", "invalid_email") from exc
    return email


def _hash_secret(purpose: str, value: str) -> str:
    key = settings.SECRET_KEY.encode()
    msg = f"{purpose}:{value}".encode()
    return hmac.new(key, msg, hashlib.sha256).hexdigest()


def get_app_base_url(request) -> str:
    configured = getattr(settings, "APP_BASE_URL", "")
    if configured:
        return configured.rstrip("/")
    return request.build_absolute_uri("/").rstrip("/")


def sanitize_next_path(next_path: str | None) -> str:
    """Only permit relative in-app paths to prevent open-redirect attacks."""
    if not next_path:
        return "/"
    candidate = next_path.strip()
    if not candidate.startswith("/") or candidate.startswith("//") or "\\" in candidate:
        return "/"
    parsed = urllib_parse.urlsplit(candidate)
    if parsed.scheme or parsed.netloc:
        return "/"
    return candidate


def is_google_oauth_enabled() -> bool:
    return bool(
        getattr(settings, "GOOGLE_CLIENT_ID", "")
        and getattr(settings, "GOOGLE_CLIENT_SECRET", "")
    )


def is_email_login_enabled() -> bool:
    return bool(
        getattr(settings, "BREVO_API_KEY", "")
        or getattr(settings, "EMAIL_HOST", "")
        or getattr(settings, "DEBUG", False)
        or getattr(settings, "TESTING", False)
    )


# ---- Passwordless Email Login (Magic Link + 6-Digit Code) ----


def _parse_brevo_sender() -> dict[str, str]:
    raw = getattr(settings, "DEFAULT_FROM_EMAIL", "").strip()
    name, addr = parseaddr(raw)
    addr = addr.strip()
    if not addr or "@" not in addr or addr.endswith("@localhost"):
        logger.error(
            "DEFAULT_FROM_EMAIL must be set to your verified Brevo sender email (got %r)",
            raw,
        )
        raise AuthServiceError(
            503,
            "Email sign-in sender is not configured on this server yet.",
            "email_not_configured",
        )
    return {"name": name.strip() or "WBT", "email": addr}


def _send_via_brevo(*, to_email: str, subject: str, text_body: str, html_body: str) -> None:
    api_key = settings.BREVO_API_KEY
    sender = _parse_brevo_sender()
    payload = json.dumps(
        {
            "sender": sender,
            "to": [{"email": to_email}],
            "subject": subject,
            "textContent": text_body,
            "htmlContent": html_body,
        }
    ).encode("utf-8")
    req = urllib_request.Request(
        BREVO_EMAILS_URL,
        data=payload,
        headers={
            "api-key": api_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "wai-badminton-tracker-v2",
        },
        method="POST",
    )
    try:
        with urllib_request.urlopen(req, timeout=10) as resp:
            if resp.status >= 400:
                raise AuthServiceError(502, "Could not send sign-in email.", "email_delivery_failed")
    except urllib_error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        logger.error("Brevo email delivery failed (%s): %s", exc.code, body[:300])
        raise AuthServiceError(
            502,
            "Could not send sign-in email right now. Please try again.",
            "email_delivery_failed",
        ) from exc
    except Exception as exc:
        logger.exception("Brevo email delivery error")
        raise AuthServiceError(
            502,
            "Could not send sign-in email right now. Please try again.",
            "email_delivery_failed",
        ) from exc


def _send_login_email(*, to_email: str, code: str, verify_url: str, expiry_minutes: int) -> None:
    subject = f"Your sign-in code: {code} — WBT"
    text_body = (
        f"Sign in to WBT\n\n"
        f"Click the magic link below to sign in instantly:\n"
        f"{verify_url}\n\n"
        f"Or enter this 6-digit verification code on the sign-in screen:\n"
        f"{code}\n\n"
        f"This link and code expire in {expiry_minutes} minutes and can only be used once.\n"
        f"If you didn't request this email, you can safely ignore it.\n"
    )
    html_body = f"""<!doctype html>
<html>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; line-height: 1.5; max-width: 480px; margin: 0 auto; padding: 24px;">
    <h2 style="margin: 0 0 12px; font-size: 20px;">Sign in to WBT</h2>
    <p style="margin: 0 0 20px; color: #475569; font-size: 14px;">
      Click the button below to sign in with one tap, or enter the 6-digit code back in the app.
    </p>
    <p style="margin: 0 0 24px;">
      <a href="{verify_url}" style="display: inline-block; background: #0f766e; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 20px; border-radius: 10px;">
        Sign in now
      </a>
    </p>
    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; text-align: center; margin-bottom: 20px;">
      <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; margin-bottom: 6px;">
        Verification code
      </div>
      <div style="font-size: 28px; font-weight: 700; letter-spacing: 0.25em; color: #0f172a; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">
        {code}
      </div>
    </div>
    <p style="margin: 0; color: #64748b; font-size: 12px;">
      This link and code expire in {expiry_minutes} minutes and can only be used once. If you didn't request this email, you can safely ignore it.
    </p>
  </body>
</html>"""

    if getattr(settings, "BREVO_API_KEY", ""):
        _send_via_brevo(
            to_email=to_email,
            subject=subject,
            text_body=text_body,
            html_body=html_body,
        )
        return

    try:
        message = EmailMultiAlternatives(
            subject=subject,
            body=text_body,
            from_email=settings.DEFAULT_FROM_EMAIL,
            to=[to_email],
        )
        message.attach_alternative(html_body, "text/html")
        message.send(fail_silently=False)
    except Exception as exc:
        logger.exception("Django email delivery error")
        raise AuthServiceError(
            502,
            "Could not send sign-in email right now. Please try again.",
            "email_delivery_failed",
        ) from exc


def resolve_active_invite_club(invite_token: str | None) -> Club | None:
    """Resolve an active club invite token, or raise 404 if a non-empty token is invalid/disabled."""
    if invite_token is None:
        return None
    cleaned = invite_token.strip()
    if not cleaned:
        return None
    club = Club.objects.filter(invite_token=cleaned, invite_enabled=True).first()
    if club is None:
        raise AuthServiceError(
            404,
            "This invite link is invalid or has been disabled.",
            "invalid_invite",
        )
    return club


def redeem_club_invite(account: Account, club: Club) -> ClubMembership:
    """
    Auto-approve an account into a club via its invite link.
    If the club is the seeded 'admins' club, also grant club creation permission.
    """
    with transaction.atomic():
        membership, created = ClubMembership.objects.get_or_create(
            club=club,
            account=account,
            defaults={
                "role": ClubMembership.Role.MEMBER,
                "status": ClubMembership.Status.APPROVED,
            },
        )
        if not created and membership.status != ClubMembership.Status.APPROVED:
            membership.status = ClubMembership.Status.APPROVED
            membership.save(update_fields=["status", "updated_at"])

        if club.is_admin_club and not account.can_create_clubs:
            account.can_create_clubs = True
            account.save(update_fields=["can_create_clubs"])

    return membership


EMAIL_CHALLENGE_RETENTION_HOURS = 24


def prune_expired_email_challenges(*, retention_hours: int = EMAIL_CHALLENGE_RETENTION_HOURS) -> int:
    """Delete expired email login challenges older than ``retention_hours``."""
    cutoff = timezone.now() - timedelta(hours=retention_hours)
    deleted, _ = EmailLoginChallenge.objects.filter(expires_at__lt=cutoff).delete()
    return deleted


def request_email_login(
    raw_email: str,
    app_base_url: str,
    *,
    invite_token: str | None = None,
    next_path: str | None = None,
) -> tuple[EmailLoginChallenge, int]:
    """Create a single-use magic-link + 6-digit code challenge and email it."""
    if not is_email_login_enabled():
        raise AuthServiceError(
            503,
            "Email sign-in is not configured on this server yet.",
            "email_not_configured",
        )

    email = normalize_email(raw_email)
    invite_club = resolve_active_invite_club(invite_token)

    existing_account = Account.objects.filter(email__iexact=email).first()
    if existing_account is not None:
        if not existing_account.is_active:
            raise AuthServiceError(403, "This account has been disabled.", "account_disabled")
    elif invite_club is None:
        raise AuthServiceError(
            403,
            "No account found for this email. Ask your club organizer for an invite link to sign up.",
            "invite_required",
        )

    now = timezone.now()
    expiry_minutes = getattr(settings, "EMAIL_LOGIN_EXPIRY_MINUTES", 15)
    cooldown_seconds = getattr(settings, "EMAIL_LOGIN_RESEND_COOLDOWN_SECONDS", 30)
    max_requests = getattr(settings, "EMAIL_LOGIN_MAX_REQUESTS_PER_WINDOW", 5)

    # Opportunistically keep EmailLoginChallenge bounded without needing an external cron job
    prune_expired_email_challenges()

    window_start = now - timedelta(minutes=expiry_minutes)
    recent_qs = EmailLoginChallenge.objects.filter(email=email, created_at__gte=window_start)

    latest = recent_qs.order_by("-created_at").first()
    if latest is not None and cooldown_seconds > 0:
        elapsed = (now - latest.created_at).total_seconds()
        if elapsed < cooldown_seconds:
            wait_seconds = max(1, int(cooldown_seconds - elapsed + 0.999))
            raise AuthServiceError(
                429,
                f"Please wait {wait_seconds} seconds before requesting another sign-in email.",
                "rate_limited",
            )

    if recent_qs.count() >= max_requests:
        raise AuthServiceError(
            429,
            "Too many sign-in requests. Please wait a few minutes and try again.",
            "rate_limited",
        )

    raw_token = secrets.token_urlsafe(32)
    raw_code = f"{secrets.randbelow(1_000_000):06d}"

    challenge = EmailLoginChallenge.objects.create(
        email=email,
        token_hash=_hash_secret("magic-token", raw_token),
        code_hash=_hash_secret("otp-code", raw_code),
        invite_club=invite_club,
        expires_at=now + timedelta(minutes=expiry_minutes),
    )

    verify_params: dict[str, str] = {"token": raw_token}
    safe_next = sanitize_next_path(next_path)
    if safe_next != "/":
        verify_params["next"] = safe_next
    verify_url = f"{app_base_url.rstrip('/')}/auth/verify?{urllib_parse.urlencode(verify_params)}"
    try:
        _send_login_email(
            to_email=email,
            code=raw_code,
            verify_url=verify_url,
            expiry_minutes=expiry_minutes,
        )
    except AuthServiceError:
        challenge.delete()
        raise

    return challenge, expiry_minutes * 60


def _get_or_create_verified_email_account(
    email: str,
    *,
    invite_club: Club | None = None,
) -> Account:
    normalized = normalize_email(email)
    active_invite = invite_club if (invite_club is not None and invite_club.invite_enabled) else None

    account = Account.objects.filter(email__iexact=normalized).first()
    if account is None:
        if active_invite is None:
            raise AuthServiceError(
                403,
                "An active club invite link is required to create an account.",
                "invite_required",
            )
        try:
            with transaction.atomic():
                account = Account.objects.create_user(
                    email=normalized,
                    password=None,
                    email_verified=True,
                )
        except IntegrityError:
            account = Account.objects.filter(email__iexact=normalized).first()
            if account is None:
                raise

    if not account.is_active:
        raise AuthServiceError(403, "This account has been disabled.", "account_disabled")

    if not account.email_verified:
        account.email_verified = True
        account.save(update_fields=["email_verified"])

    if active_invite is not None:
        redeem_club_invite(account, active_invite)

    return account


def verify_magic_link(raw_token: str) -> tuple[Account, Club | None]:
    token = raw_token.strip()
    if not token:
        raise AuthServiceError(400, "Invalid or expired sign-in link.", "invalid_token")

    now = timezone.now()
    token_hash = _hash_secret("magic-token", token)

    with transaction.atomic():
        # Avoid select_related("invite_club") here: invite_club is nullable, so
        # combining it with select_for_update() produces a LEFT OUTER JOIN ... FOR UPDATE
        # which PostgreSQL rejects with NotSupportedError.
        challenge = (
            EmailLoginChallenge.objects.select_for_update()
            .filter(token_hash=token_hash, consumed_at__isnull=True, expires_at__gt=now)
            .first()
        )
        if challenge is None:
            raise AuthServiceError(400, "Invalid or expired sign-in link.", "invalid_token")

        invite_club = (
            challenge.invite_club
            if challenge.invite_club is not None and challenge.invite_club.invite_enabled
            else None
        )
        account = _get_or_create_verified_email_account(challenge.email, invite_club=invite_club)
        EmailLoginChallenge.objects.filter(
            email=challenge.email,
            consumed_at__isnull=True,
        ).update(consumed_at=now)

    return account, invite_club


def verify_email_code(
    raw_email: str,
    raw_code: str,
    *,
    invite_token: str | None = None,
) -> tuple[Account, Club | None]:
    email = normalize_email(raw_email)
    clean_code = "".join(ch for ch in raw_code if ch not in " -")
    if len(clean_code) != 6 or not clean_code.isdigit():
        raise AuthServiceError(400, "Please enter the 6-digit verification code.", "invalid_code")

    fallback_invite_club = resolve_active_invite_club(invite_token) if invite_token else None

    now = timezone.now()
    expected_hash = _hash_secret("otp-code", clean_code)
    max_attempts = getattr(settings, "EMAIL_LOGIN_MAX_CODE_ATTEMPTS", 5)

    matched_challenge: EmailLoginChallenge | None = None
    account: Account | None = None
    redeemed_club: Club | None = None

    with transaction.atomic():
        # Avoid select_related("invite_club") here: invite_club is nullable, so
        # combining it with select_for_update() produces a LEFT OUTER JOIN ... FOR UPDATE
        # which PostgreSQL rejects with NotSupportedError.
        active_challenges = list(
            EmailLoginChallenge.objects.select_for_update()
            .filter(email=email, consumed_at__isnull=True, expires_at__gt=now)
            .order_by("-created_at")
        )
        if not active_challenges:
            raise AuthServiceError(400, "Invalid or expired sign-in code.", "invalid_code")

        for challenge in active_challenges:
            if hmac.compare_digest(challenge.code_hash, expected_hash):
                matched_challenge = challenge
                break

        if matched_challenge is None:
            for challenge in active_challenges:
                challenge.attempt_count += 1
                update_fields = ["attempt_count"]
                if challenge.attempt_count >= max_attempts:
                    challenge.consumed_at = now
                    update_fields.append("consumed_at")
                challenge.save(update_fields=update_fields)
        else:
            candidate_club = matched_challenge.invite_club or fallback_invite_club
            redeemed_club = (
                candidate_club
                if candidate_club is not None and candidate_club.invite_enabled
                else None
            )
            account = _get_or_create_verified_email_account(email, invite_club=redeemed_club)
            EmailLoginChallenge.objects.filter(
                email=email,
                consumed_at__isnull=True,
            ).update(consumed_at=now)

    if matched_challenge is None or account is None:
        raise AuthServiceError(400, "Invalid or expired sign-in code.", "invalid_code")

    return account, redeemed_club


# ---- Google OAuth 2.0 (Authorization Code + PKCE S256) ----


def get_google_redirect_uri(request) -> str:
    configured = getattr(settings, "GOOGLE_OAUTH_REDIRECT_URI", "")
    if configured:
        return configured
    return f"{get_app_base_url(request)}/api/accounts/google/callback"


def generate_pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def build_google_authorize_url(*, state: str, code_challenge: str, redirect_uri: str) -> str:
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_URL}?{urllib_parse.urlencode(params)}"


def exchange_google_code(*, code: str, code_verifier: str, redirect_uri: str) -> dict:
    form = urllib_parse.urlencode(
        {
            "code": code,
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
            "code_verifier": code_verifier,
        }
    ).encode("utf-8")
    req = urllib_request.Request(
        GOOGLE_TOKEN_URL,
        data=form,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib_request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        logger.warning("Google token exchange failed: %s", exc)
        raise AuthServiceError(
            502,
            "Could not complete Google sign-in. Please try again.",
            "google_failed",
        ) from exc


def fetch_google_userinfo(access_token: str) -> dict:
    req = urllib_request.Request(
        GOOGLE_USERINFO_URL,
        headers={"Authorization": f"Bearer {access_token}"},
        method="GET",
    )
    try:
        with urllib_request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        logger.warning("Google userinfo fetch failed: %s", exc)
        raise AuthServiceError(
            502,
            "Could not read your Google profile. Please try again.",
            "google_failed",
        ) from exc


def _decode_jwt_payload_unverified(id_token: str) -> dict:
    """Decode the payload segment of an ID token returned directly over TLS from Google."""
    parts = id_token.split(".")
    if len(parts) != 3:
        raise AuthServiceError(400, "Invalid Google ID token.", "google_failed")
    padded = parts[1] + "=" * (-len(parts[1]) % 4)
    try:
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        data = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise AuthServiceError(400, "Invalid Google ID token payload.", "google_failed") from exc
    if not isinstance(data, dict):
        raise AuthServiceError(400, "Invalid Google ID token payload.", "google_failed")
    return data


def extract_google_identity(token_response: dict) -> GoogleIdentity:
    """Validate OIDC claims from Google's direct token response (or userinfo fallback)."""
    claims: dict | None = None
    id_token = token_response.get("id_token")

    if isinstance(id_token, str) and id_token:
        claims = _decode_jwt_payload_unverified(id_token)
        if claims.get("iss") not in VALID_GOOGLE_ISSUERS:
            raise AuthServiceError(400, "Invalid Google token issuer.", "google_failed")
        if claims.get("aud") != settings.GOOGLE_CLIENT_ID:
            raise AuthServiceError(400, "Invalid Google token audience.", "google_failed")
        exp = claims.get("exp")
        if not isinstance(exp, (int, float)) or exp < time.time() - 60:
            raise AuthServiceError(400, "Google token has expired.", "google_failed")
    else:
        access_token = token_response.get("access_token")
        if not isinstance(access_token, str) or not access_token:
            raise AuthServiceError(400, "Missing Google credentials.", "google_failed")
        claims = fetch_google_userinfo(access_token)

    sub = str(claims.get("sub") or "").strip()
    raw_email = str(claims.get("email") or "").strip()
    email_verified = claims.get("email_verified") in (True, "true", "True")
    name = str(claims.get("name") or "").strip()

    if not sub or not raw_email or not email_verified:
        raise AuthServiceError(
            400,
            "Google account must have a verified email address.",
            "google_unverified_email",
        )

    email = normalize_email(raw_email)
    return GoogleIdentity(sub=sub, email=email, name=name, email_verified=True)


def _link_google_identity_to_account(account: Account, identity: GoogleIdentity) -> Account:
    if account.google_sub and account.google_sub != identity.sub:
        raise AuthServiceError(
            409,
            "This email is already linked to a different Google account.",
            "google_conflict",
        )
    update_fields: list[str] = []
    if account.google_sub != identity.sub:
        account.google_sub = identity.sub
        update_fields.append("google_sub")
    if not account.email_verified:
        account.email_verified = True
        update_fields.append("email_verified")
    if not account.display_name and identity.name:
        account.display_name = identity.name[:120]
        update_fields.append("display_name")
    if update_fields:
        account.save(update_fields=update_fields)
    return account


def get_or_create_google_account(
    identity: GoogleIdentity,
    *,
    invite_club: Club | None = None,
) -> Account:
    normalized_email = normalize_email(identity.email)
    active_invite = invite_club if (invite_club is not None and invite_club.invite_enabled) else None

    with transaction.atomic():
        account = Account.objects.filter(google_sub=identity.sub).first()
        if account is None:
            account = Account.objects.filter(email__iexact=normalized_email).first()
            if account is not None:
                account = _link_google_identity_to_account(account, identity)
            else:
                if active_invite is None:
                    raise AuthServiceError(
                        403,
                        "No account found for this Google account. Ask your club organizer for an invite link to sign up.",
                        "invite_required",
                    )
                try:
                    with transaction.atomic():
                        account = Account.objects.create_user(
                            email=normalized_email,
                            password=None,
                            display_name=identity.name[:120],
                            email_verified=True,
                            google_sub=identity.sub,
                        )
                except IntegrityError:
                    account = (
                        Account.objects.filter(google_sub=identity.sub).first()
                        or Account.objects.filter(email__iexact=normalized_email).first()
                    )
                    if account is None:
                        raise
                    account = _link_google_identity_to_account(account, identity)
        else:
            account = _link_google_identity_to_account(account, identity)

        if not account.is_active:
            raise AuthServiceError(403, "This account has been disabled.", "account_disabled")

        if active_invite is not None:
            redeem_club_invite(account, active_invite)

    return account
