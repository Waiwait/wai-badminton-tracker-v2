import uuid
from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models, transaction
from django.db.models import Q
from django.utils import timezone


class Player(models.Model):
    class Gender(models.TextChoices):
        MALE = "M", "Male"
        FEMALE = "F", "Female"

    club = models.ForeignKey(
        "accounts.Club",
        on_delete=models.CASCADE,
        related_name="players",
    )
    account = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="player_profiles",
    )
    verified = models.BooleanField(default=False)

    name = models.CharField(max_length=100)
    gender = models.CharField(
        max_length=1,
        choices=Gender.choices,
        default=Gender.MALE,
    )
    mu = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=Decimal("25.00"),
    )
    sigma = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=Decimal("4.00"),
    )
    archived = models.BooleanField(
        default=False,
        db_index=True,
        help_text="Soft-archived players are hidden from active rosters while preserving historical match and payment records.",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["club", "name"],
                condition=Q(archived=False),
                name="unique_player_name_per_club",
            ),
            models.UniqueConstraint(
                fields=["club", "account"],
                condition=Q(account__isnull=False),
                name="unique_account_per_club_player",
            ),
        ]
        indexes = [
            models.Index(
                fields=["club", "archived", "name"],
                name="tracker_player_club_arch_idx",
            ),
        ]
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.name} ({self.club.slug})"


class Session(models.Model):
    club = models.ForeignKey(
        "accounts.Club",
        on_delete=models.CASCADE,
        related_name="sessions",
    )
    uuid = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    date = models.DateField(default=timezone.localdate)
    start_time = models.TimeField(null=True, blank=True)
    duration_minutes = models.PositiveSmallIntegerField(
        default=120,
        validators=[MinValueValidator(15), MaxValueValidator(1440)],
        help_text="Descriptive session length in minutes (default 120 = 2 hours).",
    )
    court_count = models.PositiveSmallIntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(1), MaxValueValidator(50)],
        help_text="Descriptive number of courts booked for this session.",
    )
    venue = models.CharField(max_length=100, blank=True, default="Main Hall")
    active = models.BooleanField(default=True)
    signup_open = models.BooleanField(default=True)
    max_players = models.PositiveSmallIntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(1), MaxValueValidator(500)],
    )
    price = models.DecimalField(
        max_digits=7,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal("0.00")), MaxValueValidator(Decimal("9999.99"))],
        help_text="Optional session price in GBP (defaults from club settings when enabled).",
    )
    payments_enabled = models.BooleanField(
        default=False,
        help_text="Whether payment tracking is enabled for this session.",
    )
    ended_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["club"],
                condition=Q(active=True),
                name="unique_active_session_per_club",
            ),
        ]
        indexes = [
            models.Index(
                fields=["club", "-date", "-id"],
                name="tracker_sess_club_date_idx",
            ),
            models.Index(
                fields=["club", "active", "date"],
                name="tracker_sess_club_act_dt_idx",
            ),
        ]
        ordering = ["-date", "-id"]

    def save(self, *args, **kwargs):
        with transaction.atomic():
            update_fields = kwargs.get("update_fields")
            ended_session_ids: list[int] = []
            if self.active:
                self.ended_at = None
                if update_fields is not None and "ended_at" not in update_fields:
                    kwargs["update_fields"] = [*update_fields, "ended_at"]
                other_active = Session.objects.filter(
                    club_id=self.club_id,
                    active=True,
                ).exclude(pk=self.pk)
                ended_session_ids = list(other_active.values_list("id", flat=True))
                if ended_session_ids:
                    Session.objects.filter(id__in=ended_session_ids).update(
                        active=False,
                        ended_at=timezone.now(),
                    )
            elif self.pk is not None:
                was_active = Session.objects.filter(pk=self.pk, active=True).exists()
                if was_active:
                    ended_session_ids = [self.pk]
                    if self.ended_at is None:
                        self.ended_at = timezone.now()
                        if update_fields is not None and "ended_at" not in update_fields:
                            kwargs["update_fields"] = [*update_fields, "ended_at"]
            super().save(*args, **kwargs)
            if ended_session_ids:
                UpcomingMatch.objects.filter(session_id__in=ended_session_ids).delete()

    def __str__(self) -> str:
        return f"{self.club.slug} — {self.date} ({self.venue})"


class PlayerSession(models.Model):
    class PaymentMethod(models.TextChoices):
        MANUAL = "manual", "Manual"
        MONZO = "monzo", "Monzo"

    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name="player_sessions",
    )
    player = models.ForeignKey(
        Player,
        on_delete=models.CASCADE,
        related_name="player_sessions",
    )
    games_played = models.PositiveIntegerField(default=0)
    games_skipped = models.PositiveIntegerField(default=0)
    pause = models.BooleanField(default=False)
    paid = models.BooleanField(default=False)
    payment_reference = models.CharField(
        max_length=32,
        unique=True,
        null=True,
        blank=True,
        db_index=True,
        help_text="Unique payment reference embedded in Monzo.me links and matched by webhooks.",
    )
    paid_at = models.DateTimeField(null=True, blank=True)
    payment_method = models.CharField(
        max_length=16,
        choices=PaymentMethod.choices,
        blank=True,
        default="",
    )
    monzo_transaction_id = models.CharField(
        max_length=128,
        blank=True,
        default="",
        db_index=True,
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["session", "player"],
                name="unique_player_per_session",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.player.name} @ {self.session.date}"


class SessionWaitlistEntry(models.Model):
    """A player queued for a spot in a full session (first come, first served)."""

    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name="waitlist_entries",
    )
    player = models.ForeignKey(
        Player,
        on_delete=models.CASCADE,
        related_name="waitlist_entries",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["session", "player"],
                name="unique_waitlist_player_per_session",
            ),
        ]
        ordering = ["created_at", "id"]

    def __str__(self) -> str:
        return f"{self.player.name} waitlisted @ {self.session.date}"


class SessionPaymentCredit(models.Model):
    """Persistent paid entitlement for a (session, player) pair.

    Survives if the player drops out and rejoins, and moves to the recipient
    when a paid spot is transferred (so the original payer is no longer credited).
    """

    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name="payment_credits",
    )
    player = models.ForeignKey(
        Player,
        on_delete=models.CASCADE,
        related_name="session_payment_credits",
    )
    payment_method = models.CharField(
        max_length=16,
        choices=PlayerSession.PaymentMethod.choices,
        blank=True,
        default="",
    )
    paid_at = models.DateTimeField(null=True, blank=True)
    monzo_transaction_id = models.CharField(
        max_length=128,
        blank=True,
        default="",
    )
    source_payment_reference = models.CharField(
        max_length=32,
        blank=True,
        default="",
        help_text="Original payment reference (e.g. from a transferred Monzo payment).",
    )
    transferred_from = models.ForeignKey(
        Player,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="transferred_payment_credits",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["session", "player"],
                name="unique_payment_credit_per_session_player",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.player.name} paid credit @ {self.session.date}"


class Court(models.Model):
    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name="courts",
    )
    number = models.PositiveSmallIntegerField()
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["session", "number"],
                name="unique_court_number_per_session",
            ),
        ]
        ordering = ["number"]

    def __str__(self) -> str:
        return f"Court {self.number}"


class Match(models.Model):
    court = models.ForeignKey(
        Court,
        on_delete=models.CASCADE,
        related_name="matches",
    )
    started_at = models.DateTimeField(default=timezone.now)
    finished_at = models.DateTimeField(null=True, blank=True)
    finished = models.BooleanField(default=False)
    cancelled = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["court"],
                condition=Q(finished=False),
                name="unique_active_match_per_court",
            ),
        ]
        indexes = [
            models.Index(
                fields=["finished", "-finished_at", "-id"],
                name="tracker_match_fin_idx",
            ),
        ]
        ordering = ["-id"]

    def save(self, *args, **kwargs):
        if self.finished and self.finished_at is None:
            self.finished_at = timezone.now()
        elif not self.finished:
            self.finished_at = None
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"Match {self.id} on {self.court}"


class MatchTeam(models.Model):
    match = models.ForeignKey(
        Match,
        on_delete=models.CASCADE,
        related_name="teams",
    )
    team_number = models.PositiveSmallIntegerField(choices=[(1, "Team 1"), (2, "Team 2")])
    is_winner = models.BooleanField(default=False)
    score = models.PositiveSmallIntegerField(
        default=0,
        validators=[MinValueValidator(0), MaxValueValidator(30)],
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["match", "team_number"],
                name="unique_team_number_per_match",
            ),
        ]
        ordering = ["team_number"]

    def __str__(self) -> str:
        return f"Match {self.match_id} — Team {self.team_number} ({self.score})"


class MatchParticipant(models.Model):
    match_team = models.ForeignKey(
        MatchTeam,
        on_delete=models.CASCADE,
        related_name="participants",
    )
    player = models.ForeignKey(
        Player,
        on_delete=models.CASCADE,
        related_name="match_participations",
    )
    mu_before = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Player mu immediately before this match was rated.",
    )
    sigma_before = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Player sigma immediately before this match was rated.",
    )
    mu_after = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Player mu immediately after this match was rated.",
    )
    sigma_after = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Player sigma immediately after this match was rated.",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["match_team", "player"],
                name="unique_player_per_match_team",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.player.name} — {self.match_team}"


class UpcomingMatch(models.Model):
    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name="upcoming_matches",
    )
    value = models.DecimalField(max_digits=8, decimal_places=3)
    team1_player_ids = models.JSONField(default=list)
    team2_player_ids = models.JSONField(default=list)
    queue_number = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["queue_number", "-value"]

    def __str__(self) -> str:
        return f"Queue {self.queue_number} (score {self.value})"


class Pair(models.Model):
    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name="pairs",
    )
    player1_session = models.ForeignKey(
        PlayerSession,
        on_delete=models.CASCADE,
        related_name="pairs_as_player1",
    )
    player2_session = models.ForeignKey(
        PlayerSession,
        on_delete=models.CASCADE,
        related_name="pairs_as_player2",
    )

    def __str__(self) -> str:
        return f"{self.player1_session.player.name} & {self.player2_session.player.name}"


class GenderPair(models.Model):
    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name="gender_pairs",
    )
    player_session = models.ForeignKey(
        PlayerSession,
        on_delete=models.CASCADE,
        related_name="gender_pairs",
    )
    gender = models.CharField(
        max_length=1,
        choices=Player.Gender.choices,
    )

    def __str__(self) -> str:
        return f"{self.player_session.player.name} & {self.get_gender_display()}"


class MonzoWebhookEvent(models.Model):
    class Status(models.TextChoices):
        MATCHED = "matched", "Matched"
        ALREADY_PAID = "already_paid", "Already paid"
        AMOUNT_MISMATCH = "amount_mismatch", "Amount mismatch"
        UNMATCHED = "unmatched", "Unmatched"
        IGNORED = "ignored", "Ignored"

    club = models.ForeignKey(
        "accounts.Club",
        on_delete=models.CASCADE,
        related_name="monzo_webhook_events",
    )
    event_type = models.CharField(max_length=64, blank=True, default="")
    monzo_transaction_id = models.CharField(
        max_length=128,
        blank=True,
        default="",
        db_index=True,
    )
    monzo_account_id = models.CharField(max_length=64, blank=True, default="")
    amount_pence = models.IntegerField(null=True, blank=True)
    currency = models.CharField(max_length=8, blank=True, default="")
    reference_text = models.TextField(blank=True, default="")
    matched_player_session = models.ForeignKey(
        PlayerSession,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="monzo_webhook_events",
    )
    status = models.CharField(
        max_length=24,
        choices=Status.choices,
        default=Status.IGNORED,
    )
    detail = models.CharField(max_length=255, blank=True, default="")
    received_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-received_at", "-id"]
        indexes = [
            models.Index(
                fields=["club", "-received_at", "-id"],
                name="tracker_monzo_club_rec_idx",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["club", "monzo_transaction_id"],
                condition=~Q(monzo_transaction_id=""),
                name="unique_monzo_tx_per_club",
            ),
        ]

    def __str__(self) -> str:
        return f"MonzoWebhookEvent({self.club.slug}, {self.status}, {self.monzo_transaction_id})"
