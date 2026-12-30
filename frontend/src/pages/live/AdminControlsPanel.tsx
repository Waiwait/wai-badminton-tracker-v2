import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Link2,
  Pause,
  Play,
  Trash2,
  UserPlus,
} from "lucide-react";

import { ApiError } from "@/api/client";
import {
  createPair,
  deletePair,
  removePlayerFromSession,
  setPlayerPause,
  switchPlayers,
} from "@/api/tracker";
import type { Gender, PlayerBrief, SessionState } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";
import { PlayerChip } from "./PlayerChip";

interface AdminControlsPanelProps {
  sessionUuid: string;
  state: SessionState;
  activeTab: "players" | "pairs" | "swap";
  onTabChange: (tab: "players" | "pairs" | "swap") => void;
  onOpenCheckIn: () => void;
}

export function AdminControlsPanel({
  sessionUuid,
  state,
  activeTab,
  onTabChange,
  onOpenCheckIn,
}: AdminControlsPanelProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  // Pair form
  const [pairP1, setPairP1] = useState("");
  const [pairTarget, setPairTarget] = useState("");

  // Swap form
  const [swapOutId, setSwapOutId] = useState("");
  const [swapInId, setSwapInId] = useState("");

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["session", sessionUuid, "state"] });

  const pauseMutation = useMutation({
    mutationFn: ({ playerId, pause }: { playerId: number; pause: boolean }) =>
      setPlayerPause(sessionUuid, playerId, pause),
    onSuccess: (updated) => {
      invalidate();
      notify(updated.pause ? `${updated.name} paused` : `${updated.name} back in waiting list`);
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update player", "error");
    },
  });

  const removeMutation = useMutation({
    mutationFn: ({ playerId }: { playerId: number; name: string }) =>
      removePlayerFromSession(sessionUuid, playerId),
    onSuccess: (_, vars) => {
      invalidate();
      notify(`${vars.name} removed from session`);
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not remove player", "error");
    },
  });

  const createPairMutation = useMutation({
    mutationFn: () => {
      const p1Id = Number(pairP1);
      if (pairTarget.startsWith("gender_")) {
        const g = pairTarget.replace("gender_", "") as Gender;
        return createPair(sessionUuid, { player1_session_id: p1Id, required_gender: g });
      }
      return createPair(sessionUuid, {
        player1_session_id: p1Id,
        player2_session_id: Number(pairTarget),
      });
    },
    onSuccess: () => {
      invalidate();
      setPairP1("");
      setPairTarget("");
      notify("Pairing constraint added");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not create pair", "error");
    },
  });

  const deletePairMutation = useMutation({
    mutationFn: ({ id, kind }: { id: number; kind: "pair" | "gender" }) =>
      deletePair(sessionUuid, id, kind),
    onSuccess: () => {
      invalidate();
      notify("Pairing removed");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not remove pair", "error");
    },
  });

  const swapMutation = useMutation({
    mutationFn: () => switchPlayers(sessionUuid, Number(swapOutId), Number(swapInId)),
    onSuccess: (res) => {
      invalidate();
      setSwapOutId("");
      setSwapInId("");
      notify(
        res.swapped_in === "active_match"
          ? "Swapped player in active match"
          : `Swapped player in Queue ${(res.queue_number ?? 0) + 1}`
      );
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not switch players", "error");
    },
  });

  // Compute players eligible for pairing (waiting & not already paired)
  const pairedSessionIds = new Set<number>();
  for (const p of state.pairs) {
    pairedSessionIds.add(p.player1_session_id);
    if (p.player2_session_id) pairedSessionIds.add(p.player2_session_id);
  }
  const unpairedWaiting = state.waiting_players.filter(
    (p) => !pairedSessionIds.has(p.player_session_id)
  );

  // Compute active/queued players for Swap Out dropdown
  const swappableOutMap = new Map<number, { player: PlayerBrief; location: string }>();
  for (const court of state.courts) {
    if (!court.match) continue;
    for (const p of [...court.match.team1, ...court.match.team2]) {
      swappableOutMap.set(p.id, { player: p, location: `Court ${court.number}` });
    }
  }
  for (const up of state.upcoming_matches) {
    for (const p of [...up.team1, ...up.team2]) {
      if (!swappableOutMap.has(p.id)) {
        swappableOutMap.set(p.id, { player: p, location: `Queue ${up.queue_number + 1}` });
      }
    }
  }
  const swappableOut = Array.from(swappableOutMap.values()).sort((a, b) =>
    a.player.name.localeCompare(b.player.name)
  );

  function handlePairSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pairP1 || !pairTarget) return;
    createPairMutation.mutate();
  }

  function handleSwapSubmit(e: FormEvent) {
    e.preventDefault();
    if (!swapOutId || !swapInId) return;
    swapMutation.mutate();
  }

  return (
    <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
      {/* Tabs */}
      <div className="grid grid-cols-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/70 p-1.5 gap-1">
        {(
          [
            { id: "players", label: `Waiting (${state.waiting_players.length})` },
            { id: "pairs", label: `Pairs (${state.pairs.length})` },
            { id: "swap", label: "Swap" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onTabChange(t.id)}
            className={cn(
              "rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer",
              activeTab === t.id
                ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-slate-100"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="p-4 space-y-4">
        {activeTab === "players" && (
          <>
            <Button variant="secondary" className="w-full" onClick={onOpenCheckIn}>
              <UserPlus className="h-4 w-4" />
              Check in players
            </Button>

            {/* Waiting Players */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                <span>Waiting ({state.waiting_players.length})</span>
                <span>Played</span>
              </div>

              {state.waiting_players.length === 0 ? (
                <p className="rounded-xl bg-slate-50 dark:bg-slate-900/60 px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  No waiting players. Check in members from your roster.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-100 dark:border-slate-800 max-h-80 overflow-y-auto">
                  {state.waiting_players.map((p) => (
                    <div
                      key={p.player_session_id}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <PlayerChip name={p.name} gender={p.gender} mu={p.mu} />
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="text-xs text-slate-400 dark:text-slate-500 tabular-nums"
                          title="Games played / total rounds"
                        >
                          {p.games_played}/{p.games_played + p.games_skipped}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            pauseMutation.mutate({ playerId: p.player_id, pause: true })
                          }
                          title={`Pause ${p.name}`}
                          aria-label={`Pause ${p.name}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-amber-50 hover:text-amber-700 dark:hover:bg-amber-500/15 dark:hover:text-amber-300 transition-colors cursor-pointer"
                        >
                          <Pause className="h-3.5 w-3.5" />
                        </button>
                        {p.games_played === 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              removeMutation.mutate({ playerId: p.player_id, name: p.name })
                            }
                            title={`Remove ${p.name} from session`}
                            aria-label={`Remove ${p.name} from session`}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Paused Players */}
            {state.paused_players.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Paused ({state.paused_players.length})
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
                  {state.paused_players.map((p) => (
                    <div
                      key={p.player_session_id}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <PlayerChip
                        name={p.name}
                        gender={p.gender}
                        className="opacity-70"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          pauseMutation.mutate({ playerId: p.player_id, pause: false })
                        }
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/15 cursor-pointer"
                      >
                        <Play className="h-3 w-3" />
                        Resume
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {activeTab === "pairs" && (
          <div className="space-y-4">
            <form onSubmit={handlePairSubmit} className="space-y-3">
              <Select
                label="Player"
                name="pair_p1"
                value={pairP1}
                onChange={(e) => setPairP1(e.target.value)}
                required
              >
                <option value="">Select waiting player</option>
                {unpairedWaiting.map((p) => (
                  <option key={p.player_session_id} value={p.player_session_id}>
                    {p.name}
                  </option>
                ))}
              </Select>

              <Select
                label="Partner or gender preference"
                name="pair_target"
                value={pairTarget}
                onChange={(e) => setPairTarget(e.target.value)}
                required
              >
                <option value="">Select partner or gender</option>
                <option value="gender_M">Men partner only</option>
                <option value="gender_F">Women partner only</option>
                {unpairedWaiting
                  .filter((p) => String(p.player_session_id) !== pairP1)
                  .map((p) => (
                    <option key={p.player_session_id} value={p.player_session_id}>
                      {p.name}
                    </option>
                  ))}
              </Select>

              <Button
                type="submit"
                className="w-full"
                loading={createPairMutation.isPending}
                disabled={!pairP1 || !pairTarget}
              >
                <Link2 className="h-4 w-4" />
                Add pairing
              </Button>
            </form>

            {state.pairs.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-100 dark:border-slate-800">
                {state.pairs.map((pair) => (
                  <div
                    key={`${pair.kind}-${pair.id}`}
                    className="flex items-center justify-between gap-2 px-3 py-2.5"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap text-xs">
                      <PlayerChip
                        name={pair.player1_name}
                        gender={pair.player1_gender}
                        compact
                      />
                      <span className="text-slate-400 dark:text-slate-500">&amp;</span>
                      {pair.kind === "pair" && pair.player2_name && pair.player2_gender ? (
                        <PlayerChip
                          name={pair.player2_name}
                          gender={pair.player2_gender}
                          compact
                        />
                      ) : (
                        <Badge tone={pair.required_gender === "F" ? "rose" : "sky"}>
                          {pair.required_gender === "F" ? "Women only" : "Men only"}
                        </Badge>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        deletePairMutation.mutate({ id: pair.id, kind: pair.kind })
                      }
                      aria-label="Remove pairing"
                      className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === "swap" && (
          <form onSubmit={handleSwapSubmit} className="space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Replace a player currently on court or in the upcoming queue with a waiting player.
            </p>

            <Select
              label="Player to swap out"
              name="swap_out"
              value={swapOutId}
              onChange={(e) => setSwapOutId(e.target.value)}
              required
            >
              <option value="">Select active / queued player</option>
              {swappableOut.map(({ player, location }) => (
                <option key={player.id} value={player.id}>
                  {player.name} ({location})
                </option>
              ))}
            </Select>

            <Select
              label="Replacement waiting player"
              name="swap_in"
              value={swapInId}
              onChange={(e) => setSwapInId(e.target.value)}
              required
            >
              <option value="">Select waiting player</option>
              {state.waiting_players.map((p) => (
                <option key={p.player_id} value={p.player_id}>
                  {p.name}
                </option>
              ))}
            </Select>

            <Button
              type="submit"
              className="w-full"
              loading={swapMutation.isPending}
              disabled={!swapOutId || !swapInId}
            >
              <ArrowLeftRight className="h-4 w-4" />
              Switch players
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
