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
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["club", "name"],
                name="unique_player_name_per_club",
            ),
            models.UniqueConstraint(
                fields=["club", "account"],
                condition=Q(account__isnull=False),
                name="unique_account_per_club_player",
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
    venue = models.CharField(max_length=100, blank=True, default="Main Hall")
    active = models.BooleanField(default=True)
    signup_open = models.BooleanField(default=True)
    max_players = models.PositiveSmallIntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(1), MaxValueValidator(500)],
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
        ordering = ["-date", "-id"]

    def save(self, *args, **kwargs):
        with transaction.atomic():
            update_fields = kwargs.get("update_fields")
            if self.active:
                self.ended_at = None
                if update_fields is not None and "ended_at" not in update_fields:
                    kwargs["update_fields"] = [*update_fields, "ended_at"]
                Session.objects.filter(
                    club_id=self.club_id,
                    active=True,
                ).exclude(pk=self.pk).update(active=False, ended_at=timezone.now())
            elif self.pk is not None:
                was_active = Session.objects.filter(pk=self.pk, active=True).exists()
                if was_active and self.ended_at is None:
                    self.ended_at = timezone.now()
                    if update_fields is not None and "ended_at" not in update_fields:
                        kwargs["update_fields"] = [*update_fields, "ended_at"]
            super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.club.slug} — {self.date} ({self.venue})"


class PlayerSession(models.Model):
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

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["session", "player"],
                name="unique_player_per_session",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.player.name} @ {self.session.date}"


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
