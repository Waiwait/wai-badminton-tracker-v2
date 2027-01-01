from django.contrib import admin

from .models import (
    Court,
    GenderPair,
    Match,
    MatchParticipant,
    MatchTeam,
    MonzoWebhookEvent,
    Pair,
    Player,
    PlayerSession,
    Session,
    UpcomingMatch,
)


@admin.register(Player)
class PlayerAdmin(admin.ModelAdmin):
    list_display = ("name", "club", "gender", "mu", "sigma", "account", "verified", "archived")
    list_filter = ("club", "gender", "verified", "archived")
    search_fields = ("name", "account__email")
    ordering = ("club", "-mu")


@admin.register(Session)
class SessionAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "club",
        "date",
        "start_time",
        "duration_minutes",
        "court_count",
        "venue",
        "price",
        "active",
        "signup_open",
        "max_players",
        "ended_at",
        "uuid",
    )
    list_filter = ("club", "active", "signup_open")
    ordering = ("-date",)


@admin.register(PlayerSession)
class PlayerSessionAdmin(admin.ModelAdmin):
    list_display = (
        "session",
        "player",
        "games_played",
        "games_skipped",
        "pause",
        "paid",
        "payment_method",
        "payment_reference",
    )
    list_filter = ("session__club", "pause", "paid", "payment_method")
    search_fields = ("player__name", "payment_reference", "monzo_transaction_id")


@admin.register(MonzoWebhookEvent)
class MonzoWebhookEventAdmin(admin.ModelAdmin):
    list_display = (
        "club",
        "status",
        "event_type",
        "amount_pence",
        "currency",
        "monzo_transaction_id",
        "received_at",
    )
    list_filter = ("club", "status", "event_type")
    search_fields = ("monzo_transaction_id", "reference_text", "detail")
    readonly_fields = ("received_at",)


@admin.register(Court)
class CourtAdmin(admin.ModelAdmin):
    list_display = ("number", "session", "active")
    list_filter = ("session__club", "active")


@admin.register(MatchParticipant)
class MatchParticipantAdmin(admin.ModelAdmin):
    list_display = ("player", "match_team", "mu_before", "mu_after", "sigma_before", "sigma_after")
    search_fields = ("player__name",)


admin.site.register(Match)
admin.site.register(MatchTeam)
admin.site.register(UpcomingMatch)
admin.site.register(Pair)
admin.site.register(GenderPair)
