import { CheckCircle2, Clock, Copy, ExternalLink, RefreshCw } from "lucide-react";

import type { SessionViewerPayment } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { formatGbp } from "@/lib/utils";

interface SessionPaymentBannerProps {
  payment: SessionViewerPayment;
  webhookConnected?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  compact?: boolean;
}

export function SessionPaymentBanner({
  payment,
  webhookConnected = false,
  onRefresh,
  refreshing = false,
  compact = false,
}: SessionPaymentBannerProps) {
  const { notify } = useToast();
  const formattedAmount = formatGbp(payment.amount) ?? `£${payment.amount}`;

  if (payment.status === "paid") {
    const methodText =
      payment.payment_method === "monzo"
        ? "Confirmed automatically via Monzo"
        : payment.payment_method === "manual"
          ? "Confirmed by club admin"
          : "Confirmed";

    return (
      <div
        className={
          compact
            ? "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-200/80 dark:border-brand-500/30 bg-brand-50/70 dark:bg-brand-500/10 px-3 py-2 text-xs"
            : "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-200/80 dark:border-brand-500/30 bg-brand-50/70 dark:bg-brand-500/10 px-4 py-3 text-sm"
        }
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Badge tone="brand">
            <CheckCircle2 className="h-3 w-3" />
            Paid · {formattedAmount}
          </Badge>
          <span className="text-brand-900 dark:text-brand-200 font-medium">
            No payment needed
          </span>
          <span className="text-xs text-brand-700/80 dark:text-brand-300/80">
            · {methodText}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        compact
          ? "flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-200/90 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs"
          : "flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-200/90 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 px-4 py-3 text-sm"
      }
    >
      <div className="space-y-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="amber">
            <Clock className="h-3 w-3" />
            Payment pending · {formattedAmount}
          </Badge>
          <span className="inline-flex items-center gap-1 rounded-md bg-white/80 dark:bg-slate-900/70 border border-amber-200/80 dark:border-amber-500/25 px-2 py-0.5 text-xs font-mono text-amber-950 dark:text-amber-200">
            Ref: {payment.payment_reference}
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(payment.payment_reference);
                notify("Payment reference copied");
              }}
              aria-label="Copy payment reference"
              title="Copy payment reference"
              className="ml-0.5 text-amber-700 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-100 cursor-pointer"
            >
              <Copy className="h-3 w-3" />
            </button>
          </span>
        </div>
        <p className="text-xs text-amber-900/85 dark:text-amber-200/85">
          {webhookConnected
            ? "Keep the pre-filled reference and exact amount unchanged. Payments may take a few moments to go through and update automatically."
            : "Keep the reference unchanged so a club admin can confirm your payment. Payments may take a few moments to show as paid."}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {payment.monzo_me_url && (
          <a
            href={payment.monzo_me_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white shadow-2xs transition-colors"
          >
            Pay {formattedAmount} via Monzo.me
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
        {onRefresh && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRefresh}
            aria-label="Check payment status"
            title="Check payment status"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </Button>
        )}
      </div>
    </div>
  );
}
