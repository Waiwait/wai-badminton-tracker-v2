from __future__ import annotations

import json
import logging
import re
import secrets
import unicodedata
from dataclasses import dataclass
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any
from urllib import error as urllib_error
from urllib import parse as urllib_parse
from urllib import request as urllib_request

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from ninja.errors import HttpError

from accounts.models import Club

from .models import MonzoWebhookEvent, PlayerSession

logger = logging.getLogger(__name__)

MONZO_API_BASE = "https://api.monzo.com"
MONZO_ME_BASE = "https://monzo.me"

MONZO_USERNAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
MONZO_ACCOUNT_ID_RE = re.compile(r"^acc_[A-Za-z0-9]{8,60}$")

PAYMENT_REF_PREFIX = "BMT"
PAYMENT_REF_MAX_LENGTH = 18  # Fits UK Faster Payments 18-character reference limit
_MAX_DB_ID = 2_147_483_647

# Deterministic format: BMT-S{session_id}P{player_id}-{NAME} (e.g. BMT-S12P45-ALICE)
PAYMENT_REF_DETERMINISTIC_RE = re.compile(
    r"(?<![A-Z0-9])BMT[-\s_]?S(\d+)[-\s_]?P(\d+)(?:[-_]?([A-Z]+))?(?![A-Z0-9])",
    re.IGNORECASE,
)
# Combined extractor for deterministic refs and legacy random BMT-XXXXXX refs
PAYMENT_REF_EXTRACT_RE = re.compile(
    r"(?<![A-Z0-9])BMT[-\s_]?"
    r"(?:S(?P<session_id>\d+)[-\s_]?P(?P<player_id>\d+)(?:[-_]?(?P<name>[A-Z]+))?"
    r"|(?P<legacy>[A-Z0-9]{6}))"
    r"(?![A-Z0-9])",
    re.IGNORECASE,
)

# Technical transaction fields that never hold a user payment reference
_IGNORED_PAYLOAD_KEYS = frozenset(
    {
        "id",
        "account_id",
        "user_id",
        "created",
        "updated",
        "settled",
        "currency",
        "local_currency",
        "scheme",
        "category",
        "decline_reason",
        "dedupe_id",
        "originator",
    }
)

SUPPORTED_WEBHOOK_EVENT_TYPES = frozenset({"transaction.created", "transaction.updated"})

MAX_PRICE = Decimal("9999.99")
MIN_PRICE = Decimal("0.00")


def normalize_monzo_username(raw: str) -> str:
    """Clean and validate a Monzo.me username (accepts handle, @handle, or full monzo.me URL)."""
    value = raw.strip()
    if not value:
        return ""

    # Strip full URL prefix if pasted directly
    lowered = value.lower()
    for prefix in ("https://monzo.me/", "http://monzo.me/", "https://www.monzo.me/", "monzo.me/"):
        if lowered.startswith(prefix):
            value = value[len(prefix) :]
            break

    # Take first path segment and strip leading @ or slashes
    value = value.split("?", 1)[0].split("#", 1)[0].strip("/")
    if "/" in value:
        value = value.split("/", 1)[0]
    value = value.lstrip("@").strip()

    if not value:
        return ""
    if not MONZO_USERNAME_RE.match(value):
        raise HttpError(
            400,
            "Monzo.me username may only contain letters, numbers, dots, underscores, and hyphens.",
        )
    return value


def normalize_monzo_account_id(raw: str) -> str:
    value = raw.strip()
    if not value:
        return ""
    if not MONZO_ACCOUNT_ID_RE.match(value):
        raise HttpError(
            400,
            "Monzo account ID should look like 'acc_...' (copied from Monzo Developer Portal).",
        )
    return value


def parse_session_price(
    raw: Decimal | float | str | None,
    *,
    field_name: str = "price",
) -> Decimal | None:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    try:
        value = Decimal(str(raw).strip())
    except InvalidOperation as exc:
        raise HttpError(400, f"Invalid {field_name} value.") from exc
    if not value.is_finite():
        raise HttpError(400, f"Invalid {field_name} value.")
    quantized = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if quantized < MIN_PRICE or quantized > MAX_PRICE:
        raise HttpError(400, f"{field_name} must be between £0.00 and £9999.99.")
    return quantized


def price_to_pence(price: Decimal) -> int:
    return int((price * Decimal(100)).to_integral_value(rounding=ROUND_HALF_UP))


def ensure_club_webhook_secret(club: Club, *, save: bool = True) -> str:
    if club.monzo_webhook_secret:
        return club.monzo_webhook_secret
    club.monzo_webhook_secret = secrets.token_urlsafe(32)
    if save:
        club.save(update_fields=["monzo_webhook_secret"])
    return club.monzo_webhook_secret


def rotate_club_webhook_secret(club: Club) -> str:
    club.monzo_webhook_secret = secrets.token_urlsafe(32)
    club.monzo_webhook_id = ""
    club.save(update_fields=["monzo_webhook_secret", "monzo_webhook_id"])
    return club.monzo_webhook_secret


def _sanitize_name_hint(player_name: str, max_length: int) -> str:
    if max_length <= 0 or not player_name:
        return ""
    ascii_name = (
        unicodedata.normalize("NFKD", player_name)
        .encode("ascii", "ignore")
        .decode("ascii")
    )
    letters_only = re.sub(r"[^A-Za-z]+", "", ascii_name).upper()
    return letters_only[:max_length]


def build_payment_reference(session_id: int, player_id: int, player_name: str = "") -> str:
    """
    Build a deterministic, human-readable payment reference for a (session, player) pair.

    Format: ``BMT-S{session_id}P{player_id}-{NAME}`` (capped at 18 chars to fit UK Faster
    Payments limits; omits the name hint if no space remains or the name has no ASCII letters).
    """
    base = f"{PAYMENT_REF_PREFIX}-S{session_id}P{player_id}"
    remaining = PAYMENT_REF_MAX_LENGTH - len(base) - 1  # reserve 1 char for "-"
    name_hint = _sanitize_name_hint(player_name, remaining)
    if name_hint:
        return f"{base}-{name_hint}"
    return base


def generate_payment_reference(ps: PlayerSession) -> str:
    return build_payment_reference(ps.session_id, ps.player_id, ps.player.name)


def ensure_payment_reference(ps: PlayerSession) -> str:
    """Return existing payment_reference or atomically persist the deterministic one."""
    if ps.payment_reference:
        return ps.payment_reference

    candidate = generate_payment_reference(ps)
    with transaction.atomic():
        PlayerSession.objects.filter(
            Q(payment_reference__isnull=True) | Q(payment_reference=""),
            pk=ps.pk,
        ).update(payment_reference=candidate)
    ps.refresh_from_db(fields=["payment_reference"])
    if ps.payment_reference:
        return ps.payment_reference

    raise RuntimeError("Failed to persist payment reference.")


def parse_deterministic_reference(ref: str) -> tuple[int, int] | None:
    """Return ``(session_id, player_id)`` if ``ref`` is a deterministic payment reference."""
    match = PAYMENT_REF_DETERMINISTIC_RE.fullmatch(ref.strip())
    if not match:
        return None
    session_id = int(match.group(1))
    player_id = int(match.group(2))
    if not (1 <= session_id <= _MAX_DB_ID and 1 <= player_id <= _MAX_DB_ID):
        return None
    return session_id, player_id


def build_monzo_me_url(username: str, amount: Decimal, reference: str) -> str:
    cleaned_user = urllib_parse.quote(username.strip(), safe="._-")
    formatted_amount = f"{amount.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"
    query = urllib_parse.urlencode({"d": reference})
    return f"{MONZO_ME_BASE}/{cleaned_user}/{formatted_amount}?{query}"


def extract_payment_references(*texts: str) -> list[str]:
    """Extract normalized payment references (deterministic and legacy) in order, deduplicated."""
    found: list[str] = []
    seen: set[str] = set()
    for raw_text in texts:
        if not raw_text:
            continue
        variants = [raw_text]
        unquoted = urllib_parse.unquote_plus(raw_text)
        if unquoted != raw_text:
            variants.append(unquoted)
        for text in variants:
            for match in PAYMENT_REF_EXTRACT_RE.finditer(text):
                if match.group("session_id") is not None:
                    session_id = int(match.group("session_id"))
                    player_id = int(match.group("player_id"))
                    if not (1 <= session_id <= _MAX_DB_ID and 1 <= player_id <= _MAX_DB_ID):
                        continue
                    name = (match.group("name") or "").upper()
                    normalized = (
                        f"{PAYMENT_REF_PREFIX}-S{session_id}P{player_id}-{name}"
                        if name
                        else f"{PAYMENT_REF_PREFIX}-S{session_id}P{player_id}"
                    )
                else:
                    normalized = f"{PAYMENT_REF_PREFIX}-{match.group('legacy').upper()}"
                if normalized not in seen:
                    seen.add(normalized)
                    found.append(normalized)
    return found


def _collect_string_values(obj: Any, *, depth: int = 0) -> list[str]:
    """Recursively collect non-empty string values from a Monzo transaction dict."""
    if depth > 4:
        return []
    collected: list[str] = []
    if isinstance(obj, str):
        stripped = obj.strip()
        if stripped:
            collected.append(stripped)
    elif isinstance(obj, dict):
        for key, value in obj.items():
            if isinstance(key, str) and key in _IGNORED_PAYLOAD_KEYS:
                continue
            collected.extend(_collect_string_values(value, depth=depth + 1))
    elif isinstance(obj, list):
        for item in obj[:25]:
            collected.extend(_collect_string_values(item, depth=depth + 1))
    return collected


def _parse_amount_pence(data: dict[str, Any]) -> int | None:
    for key in ("amount", "local_amount"):
        raw = data.get(key)
        if isinstance(raw, bool) or raw is None:
            continue
        if isinstance(raw, int):
            return raw
        if isinstance(raw, str):
            stripped = raw.strip()
            if stripped and (stripped.isdigit() or (stripped[0] == "-" and stripped[1:].isdigit())):
                return int(stripped)
    return None


@dataclass(frozen=True)
class WebhookProcessResult:
    status: str
    detail: str
    duplicate: bool = False
    player_session_id: int | None = None


MONZO_IGNORED_RETENTION_DAYS = 30
MONZO_MATCHED_RETENTION_DAYS = 180


def prune_old_monzo_webhook_events(
    club: Club | None = None,
    *,
    ignored_days: int = MONZO_IGNORED_RETENTION_DAYS,
    matched_days: int = MONZO_MATCHED_RETENTION_DAYS,
) -> int:
    """Prune old Monzo webhook event logs so the table stays bounded over years of use."""
    now = timezone.now()
    ignored_cutoff = now - timedelta(days=ignored_days)
    matched_cutoff = now - timedelta(days=matched_days)

    qs = MonzoWebhookEvent.objects.all()
    if club is not None:
        qs = qs.filter(club=club)

    noisy_statuses = (
        MonzoWebhookEvent.Status.IGNORED,
        MonzoWebhookEvent.Status.UNMATCHED,
    )
    deleted, _ = qs.filter(
        Q(status__in=noisy_statuses, received_at__lt=ignored_cutoff)
        | Q(received_at__lt=matched_cutoff)
    ).delete()
    return deleted


def process_monzo_webhook(club: Club, payload: dict[str, Any]) -> WebhookProcessResult:
    """
    Process an incoming Monzo webhook event for a specific club.

    Handles both `transaction.created` and `transaction.updated`. Idempotent once a
    Monzo transaction ID has already matched (or been recorded as already paid), while
    allowing follow-up updates for the same transaction ID to re-evaluate if an earlier
    preliminary event arrived before notes/reference metadata was attached.
    """
    now = timezone.now()
    Club.objects.filter(pk=club.pk).update(monzo_last_webhook_at=now)
    club.monzo_last_webhook_at = now
    prune_old_monzo_webhook_events(club=club)

    event_type = str(payload.get("type") or "").strip()[:64]
    raw_data = payload.get("data")
    data: dict[str, Any] = raw_data if isinstance(raw_data, dict) else {}

    tx_id = str(data.get("id") or "").strip()[:128]
    account_id = str(data.get("account_id") or "").strip()[:64]
    amount_pence = _parse_amount_pence(data)
    currency = str(data.get("currency") or "").strip().upper()[:8]
    decline_reason = str(data.get("decline_reason") or "").strip()

    metadata = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    notes = str(data.get("notes") or "").strip()
    meta_notes = str(metadata.get("notes") or "").strip()
    meta_ref = str(metadata.get("reference") or "").strip()
    description = str(data.get("description") or "").strip()

    # Collect prioritized known fields first, then all remaining string fields in data/metadata
    all_candidate_texts: list[str] = []
    for part in (notes, meta_notes, meta_ref, description):
        if part and part not in all_candidate_texts:
            all_candidate_texts.append(part)
    for extra in _collect_string_values(metadata):
        if extra and extra not in all_candidate_texts:
            all_candidate_texts.append(extra)
    for extra in _collect_string_values(data):
        if extra and extra not in all_candidate_texts:
            all_candidate_texts.append(extra)

    # Keep a concise, deduplicated summary of reference-bearing text for admin troubleshooting
    summary_parts: list[str] = []
    for part in (notes, meta_notes, meta_ref, description):
        if part and part not in summary_parts:
            summary_parts.append(part)
    if not summary_parts:
        for extra in all_candidate_texts[:4]:
            if extra not in summary_parts:
                summary_parts.append(extra)
    reference_text = " | ".join(summary_parts)[:500]

    with transaction.atomic():
        existing: MonzoWebhookEvent | None = None
        if tx_id:
            existing = (
                MonzoWebhookEvent.objects.select_for_update()
                .filter(club=club, monzo_transaction_id=tx_id)
                .first()
            )
            if existing is not None and existing.status in {
                MonzoWebhookEvent.Status.MATCHED,
                MonzoWebhookEvent.Status.ALREADY_PAID,
            }:
                return WebhookProcessResult(
                    status=existing.status,
                    detail=existing.detail,
                    duplicate=True,
                    player_session_id=existing.matched_player_session_id,
                )

        def _record_event(
            status: str,
            detail: str,
            matched_ps: PlayerSession | None = None,
        ) -> WebhookProcessResult:
            if existing is not None:
                existing.event_type = event_type
                existing.monzo_account_id = account_id
                existing.amount_pence = amount_pence
                existing.currency = currency
                existing.reference_text = reference_text
                existing.matched_player_session = matched_ps
                existing.status = status
                existing.detail = detail[:255]
                existing.save(
                    update_fields=[
                        "event_type",
                        "monzo_account_id",
                        "amount_pence",
                        "currency",
                        "reference_text",
                        "matched_player_session",
                        "status",
                        "detail",
                    ]
                )
            else:
                try:
                    MonzoWebhookEvent.objects.create(
                        club=club,
                        event_type=event_type,
                        monzo_transaction_id=tx_id,
                        monzo_account_id=account_id,
                        amount_pence=amount_pence,
                        currency=currency,
                        reference_text=reference_text,
                        matched_player_session=matched_ps,
                        status=status,
                        detail=detail[:255],
                    )
                except IntegrityError:
                    # Concurrent duplicate delivery for the same transaction_id
                    concurrent = MonzoWebhookEvent.objects.filter(
                        club=club, monzo_transaction_id=tx_id
                    ).first()
                    if concurrent is not None:
                        return WebhookProcessResult(
                            status=concurrent.status,
                            detail=concurrent.detail,
                            duplicate=True,
                            player_session_id=concurrent.matched_player_session_id,
                        )
                    raise
            return WebhookProcessResult(
                status=status,
                detail=detail,
                duplicate=False,
                player_session_id=matched_ps.id if matched_ps else None,
            )

        if not club.payments_enabled or not club.monzo_payments_enabled:
            return _record_event(
                MonzoWebhookEvent.Status.IGNORED,
                "Monzo payments are currently disabled for this club.",
            )

        if event_type not in SUPPORTED_WEBHOOK_EVENT_TYPES:
            return _record_event(
                MonzoWebhookEvent.Status.IGNORED,
                f"Ignored event type '{event_type or 'unknown'}'.",
            )

        if club.monzo_account_id and account_id and account_id != club.monzo_account_id:
            return _record_event(
                MonzoWebhookEvent.Status.IGNORED,
                f"Transaction account ({account_id}) does not match configured club account "
                f"({club.monzo_account_id}).",
            )

        if decline_reason:
            return _record_event(
                MonzoWebhookEvent.Status.IGNORED,
                f"Ignored declined transaction ({decline_reason}).",
            )

        if amount_pence is None or amount_pence <= 0:
            return _record_event(
                MonzoWebhookEvent.Status.IGNORED,
                "Ignored outgoing or zero-value transaction.",
            )

        if currency and currency != "GBP":
            return _record_event(
                MonzoWebhookEvent.Status.IGNORED,
                f"Ignored non-GBP transaction ({currency}).",
            )

        candidate_refs = extract_payment_references(*all_candidate_texts)
        if not candidate_refs:
            return _record_event(
                MonzoWebhookEvent.Status.UNMATCHED,
                "No session payment reference (e.g. BMT-S12P45-NAME) found in transaction fields.",
            )

        matched_ps = (
            PlayerSession.objects.select_for_update()
            .select_related("session", "player")
            .filter(session__club=club, payment_reference__in=candidate_refs)
            .first()
        )
        if matched_ps is None:
            for ref in candidate_refs:
                parsed = parse_deterministic_reference(ref)
                if parsed is None:
                    continue
                session_id, player_id = parsed
                matched_ps = (
                    PlayerSession.objects.select_for_update()
                    .select_related("session", "player")
                    .filter(
                        session__club=club,
                        session_id=session_id,
                        player_id=player_id,
                    )
                    .first()
                )
                if matched_ps is not None:
                    break
        if matched_ps is None:
            return _record_event(
                MonzoWebhookEvent.Status.UNMATCHED,
                f"No signup found matching reference {', '.join(candidate_refs)}.",
            )

        session_price = matched_ps.session.price
        if not matched_ps.session.payments_enabled or session_price is None or session_price <= Decimal("0.00"):
            return _record_event(
                MonzoWebhookEvent.Status.IGNORED,
                "Matched session has no positive price configured.",
                matched_ps=matched_ps,
            )

        if matched_ps.paid:
            return _record_event(
                MonzoWebhookEvent.Status.ALREADY_PAID,
                f"{matched_ps.player.name} was already marked as paid.",
                matched_ps=matched_ps,
            )

        expected_pence = price_to_pence(session_price)
        if amount_pence != expected_pence:
            received_gbp = Decimal(amount_pence) / Decimal(100)
            return _record_event(
                MonzoWebhookEvent.Status.AMOUNT_MISMATCH,
                f"Amount mismatch for {matched_ps.player.name}: expected £{session_price:.2f}, "
                f"received £{received_gbp:.2f}.",
                matched_ps=matched_ps,
            )

        matched_ps.paid = True
        matched_ps.paid_at = now
        matched_ps.payment_method = PlayerSession.PaymentMethod.MONZO
        matched_ps.monzo_transaction_id = tx_id
        matched_ps.save(
            update_fields=["paid", "paid_at", "payment_method", "monzo_transaction_id"]
        )

        return _record_event(
            MonzoWebhookEvent.Status.MATCHED,
            f"Marked {matched_ps.player.name} as paid (£{session_price:.2f}) for "
            f"{matched_ps.session.date}.",
            matched_ps=matched_ps,
        )


# ---- Optional Monzo Developer API Helpers (Per-Club Self-Registration) ----


def _monzo_api_request(
    method: str,
    path: str,
    *,
    access_token: str,
    query_params: dict[str, str] | None = None,
    form_data: dict[str, str] | None = None,
    timeout: int = 12,
) -> dict[str, Any]:
    url = f"{MONZO_API_BASE}{path}"
    if query_params:
        url = f"{url}?{urllib_parse.urlencode(query_params)}"

    headers = {
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    body: bytes | None = None
    if form_data is not None:
        body = urllib_parse.urlencode(form_data).encode("utf-8")
        headers["Content-Type"] = "application/x-www-form-urlencoded"

    req = urllib_request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib_request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib_error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            err_body = ""
        message = f"Monzo API error (HTTP {exc.code})."
        if err_body:
            try:
                parsed = json.loads(err_body)
                api_msg = parsed.get("message") or parsed.get("error_description")
                if api_msg:
                    message = f"Monzo API error (HTTP {exc.code}): {api_msg}"
            except ValueError:
                pass
        if exc.code in (401, 403):
            raise HttpError(
                400,
                f"{message} Make sure your Monzo access token is fresh and approved in the Monzo app.",
            ) from exc
        raise HttpError(502, message) from exc
    except urllib_error.URLError as exc:
        logger.warning("Monzo API connection error: %s", exc)
        raise HttpError(502, "Could not reach the Monzo API. Please try again.") from exc


@dataclass(frozen=True)
class MonzoWebhookRegistrationResult:
    webhook_id: str
    account_id: str
    webhook_url: str
    already_registered: bool


def register_club_monzo_webhook(
    club: Club,
    *,
    access_token: str,
    webhook_url: str,
    account_id: str | None = None,
) -> MonzoWebhookRegistrationResult:
    """
    Use a club admin's one-time Monzo Developer API access token to register the
    club's central webhook URL on their Monzo account. The access token is never stored.
    """
    token = access_token.strip()
    if not token:
        raise HttpError(400, "Monzo Developer access token is required.")

    resolved_account_id = normalize_monzo_account_id(account_id or "")

    if not resolved_account_id:
        accounts_resp = _monzo_api_request("GET", "/accounts", access_token=token)
        accounts = accounts_resp.get("accounts") or []
        open_accounts = [
            acc for acc in accounts if isinstance(acc, dict) and not acc.get("closed", False)
        ]
        if not open_accounts:
            raise HttpError(
                400,
                "No open Monzo accounts were returned for this token. "
                "Ensure you approved access in the Monzo app.",
            )
        if len(open_accounts) > 1:
            options = ", ".join(
                f"{acc.get('id')} ({acc.get('description') or acc.get('type') or 'account'})"
                for acc in open_accounts
            )
            raise HttpError(
                400,
                f"Multiple Monzo accounts found ({options}). "
                "Please enter the specific Account ID you want to use.",
            )
        resolved_account_id = str(open_accounts[0].get("id") or "").strip()
        if not resolved_account_id:
            raise HttpError(502, "Monzo API returned an account without an ID.")

    # Check if this exact webhook URL is already registered on this account
    existing_resp = _monzo_api_request(
        "GET",
        "/webhooks",
        access_token=token,
        query_params={"account_id": resolved_account_id},
    )
    existing_webhooks = existing_resp.get("webhooks") or []
    for wh in existing_webhooks:
        if isinstance(wh, dict) and wh.get("url") == webhook_url and wh.get("id"):
            webhook_id = str(wh["id"])
            club.monzo_account_id = resolved_account_id
            club.monzo_webhook_id = webhook_id
            club.save(update_fields=["monzo_account_id", "monzo_webhook_id"])
            return MonzoWebhookRegistrationResult(
                webhook_id=webhook_id,
                account_id=resolved_account_id,
                webhook_url=webhook_url,
                already_registered=True,
            )

    created_resp = _monzo_api_request(
        "POST",
        "/webhooks",
        access_token=token,
        form_data={
            "account_id": resolved_account_id,
            "url": webhook_url,
        },
    )
    webhook_obj = created_resp.get("webhook") if isinstance(created_resp, dict) else None
    webhook_id = str(webhook_obj.get("id") or "") if isinstance(webhook_obj, dict) else ""
    if not webhook_id:
        raise HttpError(502, "Monzo API did not return a webhook ID.")

    club.monzo_account_id = resolved_account_id
    club.monzo_webhook_id = webhook_id
    club.save(update_fields=["monzo_account_id", "monzo_webhook_id"])

    return MonzoWebhookRegistrationResult(
        webhook_id=webhook_id,
        account_id=resolved_account_id,
        webhook_url=webhook_url,
        already_registered=False,
    )


def disconnect_club_monzo_webhook(
    club: Club,
    *,
    access_token: str | None = None,
    rotate_secret: bool = True,
) -> None:
    """
    Disconnect the club's Monzo webhook. If an access token is provided and a webhook ID
    is known, also deletes the webhook on Monzo's side. Optionally rotates the club's
    webhook secret so any previously registered webhook URL stops being accepted.
    """
    token = (access_token or "").strip()
    if token and club.monzo_webhook_id:
        _monzo_api_request(
            "DELETE",
            f"/webhooks/{urllib_parse.quote(club.monzo_webhook_id, safe='')}",
            access_token=token,
        )

    club.monzo_webhook_id = ""
    club.monzo_account_id = ""
    updates = ["monzo_webhook_id", "monzo_account_id"]
    if rotate_secret:
        club.monzo_webhook_secret = secrets.token_urlsafe(32)
        updates.append("monzo_webhook_secret")
    club.save(update_fields=updates)
