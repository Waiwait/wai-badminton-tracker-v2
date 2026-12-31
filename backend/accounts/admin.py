from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import Account, Club, ClubMembership, EmailLoginChallenge


@admin.register(Account)
class AccountAdmin(UserAdmin):
    model = Account
    list_display = (
        "email",
        "display_name",
        "email_verified",
        "can_create_clubs",
        "is_staff",
        "is_superuser",
        "is_active",
    )
    list_filter = ("email_verified", "can_create_clubs", "is_staff", "is_superuser", "is_active")
    search_fields = ("email", "display_name", "google_sub")
    ordering = ("email",)

    fieldsets = (
        (None, {"fields": ("email", "password")}),
        ("Profile", {"fields": ("display_name", "email_verified", "google_sub")}),
        (
            "Permissions",
            {
                "fields": (
                    "is_active",
                    "can_create_clubs",
                    "is_staff",
                    "is_superuser",
                    "groups",
                    "user_permissions",
                )
            },
        ),
        ("Important dates", {"fields": ("last_login", "date_joined")}),
    )
    add_fieldsets = (
        (
            None,
            {
                "classes": ("wide",),
                "fields": (
                    "email",
                    "display_name",
                    "password1",
                    "password2",
                    "can_create_clubs",
                    "is_staff",
                ),
            },
        ),
    )


@admin.register(EmailLoginChallenge)
class EmailLoginChallengeAdmin(admin.ModelAdmin):
    list_display = ("email", "created_at", "expires_at", "consumed_at", "attempt_count")
    search_fields = ("email",)
    readonly_fields = ("email", "token_hash", "code_hash", "created_at", "expires_at", "consumed_at", "attempt_count")


@admin.register(Club)
class ClubAdmin(admin.ModelAdmin):
    list_display = (
        "name",
        "slug",
        "is_admin_club",
        "invite_enabled",
        "session_signups_enabled",
        "payments_enabled",
        "monzo_payments_enabled",
        "default_session_price",
        "created_at",
    )
    list_filter = (
        "is_admin_club",
        "invite_enabled",
        "session_signups_enabled",
        "payments_enabled",
        "monzo_payments_enabled",
    )
    search_fields = ("name", "slug", "monzo_username")
    prepopulated_fields = {"slug": ("name",)}


@admin.register(ClubMembership)
class ClubMembershipAdmin(admin.ModelAdmin):
    list_display = ("account", "club", "role", "status", "created_at")
    list_filter = ("role", "status", "club")
    search_fields = ("account__email", "club__name", "club__slug")
