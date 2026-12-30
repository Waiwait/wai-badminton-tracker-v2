from decimal import Decimal

from django.conf import settings
from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone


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

        return self.create_user(email=email, password=password, **extra_fields)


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
    expires_at = models.DateTimeField()
    consumed_at = models.DateTimeField(null=True, blank=True)
    attempt_count = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["email", "-created_at"], name="accounts_em_email_created_idx"),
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

    # Optional Monzo.me & webhook session payment settings
    monzo_payments_enabled = models.BooleanField(
        default=False,
        help_text="Enable Monzo.me payment links and session pricing for sign-ups.",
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
        help_text="Default session price in GBP when Monzo payments are enabled.",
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

    def __str__(self) -> str:
        return self.name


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
