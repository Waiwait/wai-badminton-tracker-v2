import { useEffect, useRef } from "react";
import { CheckCircle2, Clock, Copy, ExternalLink, RefreshCw } from "lucide-react";

import type { SessionInfo } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { formatGbp, formatSessionDate } from "@/lib/utils";

interface SessionPaymentModalProps {
  session: SessionInfo | null;
  onClose: () => void;
  onRefresh: () => void;
  refreshing?: boolean;
}

export function SessionPaymentModal({
  session,
  onClose,
  onRefresh,
  refreshing = false,
}: SessionPaymentModalProps) {
  const { notify } = useToast();
  const payment = session?.viewer_payment ?? null;
  const prevStatusRef = useRef<string | null>(null);

  useEffect(() => {
    const currentStatus = payment?.status ?? null;
    if (prevStatusRef.current === "pending" && currentStatus === "paid") {
      notify("Payment confirmed! You're all set.");
    }
    prevStatusRef.current = currentStatus;
  }, [payment?.status, notify]);

  if (!session || !payment) {
    return null;
  }

  const formattedAmount = formatGbp(payment.amount) ?? `£${payment.amount}`;
  const isPaid = payment.status === "paid";
  const webhookConnected = Boolean(session.monzo_webhook_connected);

  return (
    <Modal
      open={Boolean(session && payment)}
      onClose={onClose}
      title={isPaid ? "Payment confirmed" : "You're signed up — pay via Monzo.me"}
      description={`${session.venue} · ${formatSessionDate(session.date)}`}
    >
      {isPaid ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-brand-200/80 dark:border-brand-500/30 bg-brand-50/70 dark:bg-brand-500/10 p-4 flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-brand-700 dark:text-brand-300 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-brand-950 dark:text-brand-100">
                Paid {formattedAmount} — no payment needed
              </p>
              <p className="text-xs text-brand-800/85 dark:text-brand-200/85">
                {payment.payment_method === "monzo"
                  ? "Confirmed automatically via Monzo."
                  : payment.payment_method === "manual"
                    ? "Marked as paid by a club admin."
                    : "Your payment has been confirmed."}
              </p>
            </div>
          </div>

          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Session fee
              </span>
              <span className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {formattedAmount}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Payment reference
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                {payment.payment_reference}
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(payment.payment_reference);
                    notify("Payment reference copied");
                  }}
                  aria-label="Copy reference"
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
          </div>

          {payment.monzo_me_url && (
            <a
              href={payment.monzo_me_url}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white shadow-2xs transition-colors"
            >
              Pay {formattedAmount} via Monzo.me
              <ExternalLink className="h-4 w-4" />
            </a>
          )}

          <div className="rounded-xl border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/10 px-3.5 py-2.5 space-y-1.5 text-xs text-amber-950 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <Badge tone="amber">
                <Clock className="h-3 w-3" />
                Payment pending
              </Badge>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-800/85 dark:text-amber-300/85">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                Checking automatically
              </span>
            </div>
            <p className="text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
              Payments may take a few moments to go through after you complete payment in Monzo.{" "}
              {webhookConnected
                ? "Keep the pre-filled reference and exact amount unchanged — this window updates automatically once confirmed."
                : "Keep the reference unchanged so a club admin can confirm your payment."}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onRefresh}
              loading={refreshing}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Check status
            </Button>
            <Button type="button" variant="secondary" onClick={onClose}>
              Pay later
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
