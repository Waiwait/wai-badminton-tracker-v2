import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";

import { ApiError } from "@/api/client";
import { resetClubPlayersSigma } from "@/api/tracker";
import type { Player } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

interface ResetSigmaModalProps {
  open: boolean;
  onClose: () => void;
  slug: string;
  players: Player[];
}

export function ResetSigmaModal({ open, onClose, slug, players }: ResetSigmaModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const playersToUpdate = players.filter((p) => Number(p.sigma ?? "4.00") !== 4);

  const resetMutation = useMutation({
    mutationFn: () => resetClubPlayersSigma(slug, "4.00"),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      if (res.updated_count === 0) {
        notify(`All ${res.total_players} club players already have σ = ${res.sigma}`);
      } else {
        notify(
          `Reset σ to ${res.sigma} for ${res.updated_count} player${res.updated_count === 1 ? "" : "s"}`
        );
      }
      onClose();
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not reset player variance", "error");
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Reset variance (σ) to 4.00"
      description="Reset rating uncertainty (σ) back to 4.00 for every player in this club."
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3.5 space-y-1.5 text-sm">
          <p className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
            {players.length === 0
              ? "There are no players in this club yet."
              : playersToUpdate.length === 0
                ? `All ${players.length} club player${players.length === 1 ? "" : "s"} already have σ = 4.00.`
                : `${playersToUpdate.length} of ${players.length} player${players.length === 1 ? "" : "s"} will have σ reset to 4.00.`}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            All skill strength (μ) ratings remain unchanged. Resetting σ to 4.00 lets ratings adjust
            more quickly again after a break or new season.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={players.length === 0 || playersToUpdate.length === 0}
            loading={resetMutation.isPending}
            onClick={() => resetMutation.mutate()}
          >
            <RotateCcw className="h-4 w-4" />
            Reset σ to 4.00
          </Button>
        </div>
      </div>
    </Modal>
  );
}
