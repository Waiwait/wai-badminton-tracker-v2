import secrets
from decimal import Decimal

from django.conf import settings
from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone

ADMINS_CLUB_SLUG = "admins"
ADMINS_CLUB_NAME = "Admins"


def generate_invite_token() -> str:
    return secrets.token_urlsafe(24)


class AccountManager(BaseUserManager):
    def create_user(self, email: str, password: str | None = None, **extra_fields):
        if not email:
            raise ValueError("Email address is required.")
        email = self.normalize_email(email).strip().lower()
        account = self.model(email=email, **extra_fields)
        if password:
            account.set_password(password)
        else:
            account.set_unusable_password()
        account.save(using=self._db)
        return account

    def create_superuser(self, email: str, password: str | None = None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("email_verified", True)
        extra_fields.setdefault("can_create_clubs", True)

        if extra_fields.get("is_staff") is not True:
            raise ValueError("Superuser must have is_staff=True.")
        if extra_fields.get("is_superuser") is not True:
            raise ValueError("Superuser must have is_superuser=True.")

        account = self.create_user(email=email, password=password, **extra_fields)
        ensure_superadmin_in_admins_club(account)
        return account


class Account(AbstractBaseUser, PermissionsMixin):
    email = models.EmailField(unique=True)
    display_name = models.CharField(max_length=120, blank=True)
    email_verified = models.BooleanField(default=False)
    google_sub = models.CharField(max_length=255, unique=True, null=True, blank=True)
    can_create_clubs = models.BooleanField(
        default=False,
        help_text="Allows this user to create new clubs.",
    )

    is_staff = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    date_joined = models.DateTimeField(default=timezone.now)

    objects = AccountManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS: list[str] = []

    class Meta:
        ordering = ["email"]
        constraints = [
            models.UniqueConstraint(
                Lower("email"),
                name="unique_account_email_ci",
            ),
        ]

    def clean(self) -> None:
        super().clean()
        if self.email:
            self.email = self.email.strip().lower()

    def save(self, *args, **kwargs):
        if self.email:
            self.email = self.email.strip().lower()
        return super().save(*args, **kwargs)

    @property
    def has_club_creation_permission(self) -> bool:
        return bool(self.is_superuser or self.can_create_clubs)

    def __str__(self) -> str:
        return self.display_name or self.email


class EmailLoginChallenge(models.Model):
    """Single-use passwordless email challenge (supports both magic link & 6-digit code)."""

    email = models.EmailField(db_index=True)
    token_hash = models.CharField(max_length=64, unique=True)
    code_hash = models.CharField(max_length=64)
    invite_club = models.ForeignKey(
        "Club",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="email_login_challenges",
    )
    expires_at = models.DateTimeField()
    consumed_at = models.DateTimeField(null=True, blank=True)
    attempt_count = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["email", "-created_at"], name="accounts_em_email_created_idx"),
            models.Index(fields=["expires_at"], name="accounts_em_expires_idx"),
        ]

    @property
    def is_consumed(self) -> bool:
        return self.consumed_at is not None

    @property
    def is_expired(self) -> bool:
        return timezone.now() >= self.expires_at

    def __str__(self) -> str:
        state = "consumed" if self.is_consumed else ("expired" if self.is_expired else "active")
        return f"EmailLoginChallenge({self.email}, {state})"


def default_club_venues() -> list[str]:
    return ["Main Hall"]


class Club(models.Model):
    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=120, unique=True)
    max_courts = models.PositiveSmallIntegerField(
        default=4,
        validators=[MinValueValidator(1), MaxValueValidator(50)],
    )
    timezone = models.CharField(max_length=64, default="Europe/London")
    venues = models.JSONField(
        default=default_club_venues,
        blank=True,
        help_text="Saved session locations shown in the session dropdown.",
    )

    # Club invite link & system flags
    invite_token = models.CharField(
        max_length=64,
        unique=True,
        null=True,
        blank=True,
        db_index=True,
        help_text="Reusable secret token for this club's invite URL.",
    )
    invite_enabled = models.BooleanField(
        default=True,
        help_text="Allow users to sign up and join immediately via this club's invite URL.",
    )
    is_admin_club = models.BooleanField(
        default=False,
        help_text="Special platform club whose invite links grant club creator access.",
    )

    # Per-club matchmaking weights
    games_played_weight = models.PositiveIntegerField(
        default=25,
        help_text="Playtime fairness weight",
    )
    fairness_weight = models.PositiveIntegerField(
        default=10,
        help_text="Overall match skill fairness (win differential) weight",
    )
    played_with_weight = models.PositiveIntegerField(
        default=7,
        help_text="Teammate repeat penalty weight",
    )
    played_against_weight = models.PositiveIntegerField(
        default=4,
        help_text="Opponent repeat penalty weight",
    )
    gender_weight = models.PositiveIntegerField(
        default=2,
        help_text="Gender balance weight",
    )
    skill_difference_weight = models.PositiveIntegerField(
        default=3,
        help_text="Intra-team skill gap penalty weight",
    )

    # Cascading feature settings: Future sessions & sign-ups -> Payments -> Monzo.me
    session_signups_enabled = models.BooleanField(
        default=False,
        help_text="Enable scheduling future sessions and member self-sign-ups.",
    )
    payments_enabled = models.BooleanField(
        default=False,
        help_text="Enable the Payments tab in Members and session fee tracking (requires sign-ups enabled).",
    )

    # Optional Monzo.me & webhook session payment settings (cascades under payments_enabled)
    monzo_payments_enabled = models.BooleanField(
        default=False,
        help_text="Enable Monzo.me payment links and webhook confirmation (requires payments enabled).",
    )
    monzo_username = models.CharField(
        max_length=100,
        blank=True,
        default="",
        help_text="Monzo.me username (the path segment after monzo.me/).",
    )
    default_session_price = models.DecimalField(
        max_digits=7,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal("0.00")), MaxValueValidator(Decimal("9999.99"))],
        help_text="Default session price in GBP when payments are enabled.",
    )
    monzo_webhook_secret = models.CharField(
        max_length=64,
        unique=True,
        null=True,
        blank=True,
        help_text="Per-club secret token embedded in the central Monzo webhook URL.",
    )
    monzo_account_id = models.CharField(
        max_length=64,
        blank=True,
        default="",
        help_text="Optional Monzo account ID (acc_...) to match incoming webhook transactions.",
    )
    monzo_webhook_id = models.CharField(
        max_length=64,
        blank=True,
        default="",
        help_text="Monzo webhook ID when registered through the Monzo Developer API.",
    )
    monzo_last_webhook_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="Timestamp of the most recent Monzo webhook event received for this club.",
    )

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def save(self, *args, **kwargs):
        if self.invite_enabled and not self.invite_token:
            self.invite_token = generate_invite_token()
            update_fields = kwargs.get("update_fields")
            if update_fields is not None and "invite_token" not in update_fields:
                kwargs["update_fields"] = [*update_fields, "invite_token"]
        return super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.name


def ensure_admins_club() -> Club:
    """Ensure the seeded special 'admins' club exists with an active invite token."""
    club, _ = Club.objects.get_or_create(
        slug=ADMINS_CLUB_SLUG,
        defaults={
            "name": ADMINS_CLUB_NAME,
            "max_courts": 4,
            "is_admin_club": True,
            "invite_enabled": True,
            "invite_token": generate_invite_token(),
        },
    )
    updates: list[str] = []
    if not club.is_admin_club:
        club.is_admin_club = True
        updates.append("is_admin_club")
    if club.invite_enabled and not club.invite_token:
        club.invite_token = generate_invite_token()
        updates.append("invite_token")
    if updates:
        club.save(update_fields=updates)
    return club


def ensure_superadmin_in_admins_club(account: Account) -> "ClubMembership":
    """Ensure a superuser is an approved owner of the special 'admins' club."""
    club = ensure_admins_club()
    membership, created = ClubMembership.objects.get_or_create(
        club=club,
        account=account,
        defaults={
            "role": ClubMembership.Role.OWNER,
            "status": ClubMembership.Status.APPROVED,
        },
    )
    if not created and (
        membership.role != ClubMembership.Role.OWNER
        or membership.status != ClubMembership.Status.APPROVED
    ):
        membership.role = ClubMembership.Role.OWNER
        membership.status = ClubMembership.Status.APPROVED
        membership.save(update_fields=["role", "status", "updated_at"])
    return membership


class ClubMembership(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        ADMIN = "admin", "Admin"
        MEMBER = "member", "Member"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    club = models.ForeignKey(
        Club,
        on_delete=models.CASCADE,
        related_name="memberships",
    )
    account = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="club_memberships",
    )
    role = models.CharField(
        max_length=16,
        choices=Role.choices,
        default=Role.MEMBER,
    )
    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.PENDING,
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["club", "account"],
                name="unique_club_account_membership",
            ),
        ]
        ordering = ["-created_at"]

    @property
    def is_club_admin(self) -> bool:
        return self.status == self.Status.APPROVED and self.role in {
            self.Role.OWNER,
            self.Role.ADMIN,
        }

    def __str__(self) -> str:
        return f"{self.account.email} @ {self.club.slug} ({self.role}, {self.status})"
