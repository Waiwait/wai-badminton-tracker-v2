import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRightLeft, ChevronLeft, Hourglass } from "lucide-react";

import { ApiError } from "@/api/client";
import { getTransferCandidates, transferSessionSpot } from "@/api/tracker";
import type { SessionInfo, TransferCandidate } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PlayerChip } from "@/pages/live/PlayerChip";

interface TransferSpotModalProps {
  session: SessionInfo | null;
  onClose: () => void;
  onTransferred: (updated: SessionInfo, toName: string) => void;
  onError: (message: string) => void;
}

export function TransferSpotModal({
  session,
  onClose,
  onTransferred,
  onError,
}: TransferSpotModalProps) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<TransferCandidate | null>(null);

  const uuid = session?.uuid ?? null;
  const { data: candidates = [], isLoading } = useQuery({
    queryKey: ["session", uuid, "transfer-candidates"],
    queryFn: () => getTransferCandidates(uuid as string),
    enabled: Boolean(uuid),
  });

  const transferMutation = useMutation({
    mutationFn: (target: TransferCandidate) => transferSessionSpot(uuid as string, target.player_id),
    onSuccess: (updated, target) => {
      onTransferred(updated, target.name);
      handleClose();
    },
    onError: (err) => {
      onError(err instanceof ApiError ? err.message : "Could not transfer spot");
    },
  });

  function handleClose() {
    setSearch("");
    setSelected(null);
    onClose();
  }

  const term = search.trim().toLowerCase();
  const filtered = term ? candidates.filter((c) => c.name.toLowerCase().includes(term)) : candidates;
  // Candidates arrive with queued players first, in queue order.
  const queued = filtered.filter((c) => c.waitlist_position != null);
  const others = filtered.filter((c) => c.waitlist_position == null);

  function renderRow(c: TransferCandidate) {
    return (
      <button
        key={c.player_id}
        type="button"
        onClick={() => setSelected(c)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
      >
        <PlayerChip name={c.name} gender={c.gender} skillTier={c.skill_tier} compact />
        {c.waitlist_position != null && (
          <Badge tone="amber">
            <Hourglass className="h-3 w-3" />#{c.waitlist_position} in queue
          </Badge>
        )}
      </button>
    );
  }

  return (
    <Modal
      open={session !== null}
      onClose={handleClose}
      title={selected ? "Confirm transfer" : "Transfer your spot"}
      description={
        selected
          ? undefined
          : "Hand your spot to someone else in the club. Players waiting in the queue are listed first."
      }
    >
      {selected ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-700 dark:text-slate-300">
            Transfer your spot to <span className="font-semibold">{selected.name}</span>? You'll
            be removed from this session and they'll take your place
            {session?.viewer_payment?.status === "paid"
              ? ", and your payment will be credited to them (if you rejoin later, you'll need to pay again)"
              : ""}
            .
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSelected(null)}>
              <ChevronLeft className="h-3.5 w-3.5" />
              Back
            </Button>
            <Button loading={transferMutation.isPending} onClick={() => transferMutation.mutate(selected)}>
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Confirm transfer
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <Input
            placeholder="Search club members…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search club members"
          />
          {isLoading ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">Loading…</p>
          ) : filtered.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No players available.
            </p>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
              {queued.length > 0 && (
                <>
                  <p className="bg-amber-50/60 dark:bg-amber-500/10 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    Waiting in the queue
                  </p>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {queued.map(renderRow)}
                  </div>
                </>
              )}
              {others.length > 0 && (
                <>
                  {queued.length > 0 && (
                    <p className="bg-slate-50 dark:bg-slate-900/50 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Everyone else
                    </p>
                  )}
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {others.map(renderRow)}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
