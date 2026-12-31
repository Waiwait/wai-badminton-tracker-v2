import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, AlertTriangle, CheckCircle2, UserMinus } from "lucide-react";

import { ApiError } from "@/api/client";
import { previewInactiveClubPlayers, removeInactiveClubPlayers } from "@/api/tracker";
import type { InactivePlayer } from "@/api/types";
import { Badge, GenderBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

interface RemoveInactivePlayersModalProps {
  open: boolean;
  onClose: () => void;
  slug: string;
}

const INACTIVE_MONTHS = 6;

function formatDateOnly(isoValue: string): string {
  return isoValue.slice(0, 10);
}

export function RemoveInactivePlayersModal({
  open,
  onClose,
  slug,
}: RemoveInactivePlayersModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const {
    data: preview,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["club", slug, "inactive-players", INACTIVE_MONTHS],
    queryFn: () => previewInactiveClubPlayers(slug, INACTIVE_MONTHS),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
  });

  useEffect(() => {
    if (open && preview) {
      setSelectedIds(preview.players.map((p) => p.id));
    } else if (!open) {
      setSelectedIds([]);
    }
  }, [open, preview]);

  const removeMutation = useMutation({
    mutationFn: () =>
      removeInactiveClubPlayers(slug, {
        months: INACTIVE_MONTHS,
        player_ids: selectedIds,
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "memberships"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "inactive-players"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "settings"] });

      const playerLabel = `${res.removed_players} inactive player${res.removed_players === 1 ? "" : "s"}`;
      if (res.removed_memberships > 0) {
        notify(
          `Removed ${playerLabel} and ${res.removed_memberships} club membership${res.removed_memberships === 1 ? "" : "s"}`
        );
      } else {
        notify(`Removed ${playerLabel}`);
      }
      onClose();
    },
    onError: (err) => {
      notify(
        err instanceof ApiError ? err.message : "Could not remove inactive players",
        "error"
      );
    },
  });

  const inactivePlayers: InactivePlayer[] = preview?.players ?? [];
  const selectedSet = new Set(selectedIds);
  const allSelected =
    inactivePlayers.length > 0 && selectedIds.length === inactivePlayers.length;
  const membershipsToRemove = inactivePlayers.filter(
    (p) => selectedSet.has(p.id) && p.will_remove_membership
  ).length;

  function togglePlayer(playerId: number) {
    setSelectedIds((prev) =>
      prev.includes(playerId) ? prev.filter((id) => id !== playerId) : [...prev, playerId]
    );
  }

  function toggleAll() {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(inactivePlayers.map((p) => p.id));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Remove inactive club members"
      description={`Players who haven't attended a session in the past ${INACTIVE_MONTHS} months. Players added within the last ${INACTIVE_MONTHS} months are kept.`}
    >
      <div className="space-y-4">
        {isLoading ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 text-sm text-slate-500 dark:text-slate-400">
            Checking player attendance...
          </div>
        ) : isError ? (
          <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 p-4 space-y-2">
            <p className="flex items-center gap-2 text-sm font-medium text-rose-800 dark:text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {error instanceof ApiError
                ? error.message
                : "Could not load inactive players preview."}
            </p>
            <Button type="button" size="sm" variant="secondary" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : inactivePlayers.length === 0 ? (
          <div className="rounded-xl border border-brand-200/80 dark:border-brand-500/25 bg-brand-50/70 dark:bg-brand-500/10 p-4 space-y-1">
            <p className="flex items-center gap-2 text-sm font-medium text-brand-900 dark:text-brand-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              No inactive players found
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Everyone in Members either attended a session on or after{" "}
              <span className="font-mono">{preview?.cutoff_date}</span> or was added within the
              past {INACTIVE_MONTHS} months.
            </p>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-3.5 space-y-1 text-xs text-amber-950 dark:text-amber-200">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Cutoff date: {preview?.cutoff_date}
              </p>
              <p className="text-amber-900/90 dark:text-amber-200/85">
                Removing a player deletes their member profile and also removes any linked
                non-admin club account membership. Club admins and owners keep their account
                access.
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                Selected {selectedIds.length} of {inactivePlayers.length} inactive player
                {inactivePlayers.length === 1 ? "" : "s"}
                {membershipsToRemove > 0
                  ? ` (${membershipsToRemove} membership${membershipsToRemove === 1 ? "" : "s"})`
                  : ""}
              </span>
              <button
                type="button"
                onClick={toggleAll}
                className="font-medium text-brand-700 hover:text-brand-800 dark:text-brand-400 dark:hover:text-brand-300 cursor-pointer"
              >
                {allSelected ? "Deselect all" : "Select all"}
              </button>
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40">
              {inactivePlayers.map((player) => {
                const checked = selectedSet.has(player.id);
                return (
                  <label
                    key={player.id}
                    className="flex items-start gap-3 px-3.5 py-2.5 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePlayer(player.id)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-brand-700 focus:ring-brand-600/30 cursor-pointer"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {player.name}
                        </span>
                        <GenderBadge gender={player.gender} />
                        {player.will_remove_membership && (
                          <Badge tone="amber">Removes membership</Badge>
                        )}
                        {!player.will_remove_membership &&
                          (player.membership_role === "admin" ||
                            player.membership_role === "owner") && (
                            <Badge tone="neutral">Admin account kept</Badge>
                          )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {player.last_attended
                          ? `Last attended: ${player.last_attended}`
                          : `Never attended · added ${formatDateOnly(player.created_at)}`}
                        {" · "}μ {player.mu} · σ {player.sigma}
                      </p>
                      {player.linked_account_email && (
                        <p className="text-xs text-slate-400 dark:text-slate-500 truncate">
                          Linked account: {player.linked_account_email}
                        </p>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            {inactivePlayers.length === 0 ? "Close" : "Cancel"}
          </Button>
          {inactivePlayers.length > 0 && (
            <Button
              type="button"
              variant="danger"
              disabled={selectedIds.length === 0}
              loading={removeMutation.isPending}
              onClick={() => removeMutation.mutate()}
            >
              <UserMinus className="h-4 w-4" />
              Remove {selectedIds.length} player{selectedIds.length === 1 ? "" : "s"}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
