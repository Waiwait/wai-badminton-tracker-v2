from django.core.management import call_command
from django.core.management.base import BaseCommand

from accounts.auth_services import prune_expired_email_challenges
from tracker.models import UpcomingMatch
from tracker.monzo import prune_old_monzo_webhook_events


class Command(BaseCommand):
    help = (
        "Prune expired login challenges, old Monzo webhook logs, orphaned queue candidates "
        "on ended sessions, and expired Django HTTP sessions."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--email-hours",
            type=int,
            default=24,
            help="Delete expired email login challenges older than this many hours (default: 24).",
        )
        parser.add_argument(
            "--monzo-ignored-days",
            type=int,
            default=30,
            help="Delete ignored/unmatched Monzo webhook events older than this many days (default: 30).",
        )
        parser.add_argument(
            "--monzo-matched-days",
            type=int,
            default=180,
            help="Delete matched/already-paid/mismatch Monzo webhook events older than this many days (default: 180).",
        )

    def handle(self, *args, **options):
        email_deleted = prune_expired_email_challenges(
            retention_hours=max(1, int(options["email_hours"]))
        )
        monzo_deleted = prune_old_monzo_webhook_events(
            ignored_days=max(1, int(options["monzo_ignored_days"])),
            matched_days=max(1, int(options["monzo_matched_days"])),
        )
        upcoming_deleted, _ = UpcomingMatch.objects.filter(session__active=False).delete()
        call_command("clearsessions")

        self.stdout.write(
            self.style.SUCCESS(
                f"Cleanup complete: {email_deleted} expired email challenges, "
                f"{monzo_deleted} old Monzo webhook events, "
                f"{upcoming_deleted} orphaned upcoming matches, and expired HTTP sessions cleared."
            )
        )
