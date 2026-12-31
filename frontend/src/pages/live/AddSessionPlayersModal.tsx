import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Search, UserPlus } from "lucide-react";

import { ApiError } from "@/api/client";
import { addPlayersToSession, createClubPlayer, listClubPlayers } from "@/api/tracker";
import type { Gender } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";
import { PlayerChip } from "./PlayerChip";

interface AddSessionPlayersModalProps {
  open: boolean;
  onClose: () => void;
  clubSlug: string;
  sessionUuid: string;
  existingPlayerIds: Set<number>;
}

export function AddSessionPlayersModal({
  open,
  onClose,
  clubSlug,
  sessionUuid,
  existingPlayerIds,
}: AddSessionPlayersModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [mode, setMode] = useState<"roster" | "new">("roster");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  // Walk-in new player state
  const [newName, setNewName] = useState("");
  const [newGender, setNewGender] = useState<Gender>("M");
  const [newMu, setNewMu] = useState("25.00");

  const { data: rosterPage, isLoading } = useQuery({
    queryKey: ["club", clubSlug, "players", "checkin", search.trim()],
    queryFn: () =>
      listClubPlayers(clubSlug, {
        q: search.trim() || undefined,
        pageSize: 200,
      }),
    enabled: open,
  });

  const roster = rosterPage?.items ?? [];
  const available = roster.filter((p) => !existingPlayerIds.has(p.id));
  const filtered = available;

  const checkInMutation = useMutation({
    mutationFn: (ids: number[]) => addPlayersToSession(sessionUuid, ids),
    onSuccess: (_, ids) => {
      queryClient.invalidateQueries({ queryKey: ["session", sessionUuid, "state"] });
      setSelectedIds([]);
      setSearch("");
      onClose();
      notify(`Checked in ${ids.length} player${ids.length === 1 ? "" : "s"}`);
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not check in players", "error");
    },
  });

  const createAndCheckInMutation = useMutation({
    mutationFn: async () => {
      const created = await createClubPlayer(clubSlug, {
        name: newName.trim(),
        gender: newGender,
        mu: newMu,
      });
      await addPlayersToSession(sessionUuid, [created.id]);
      return created;
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["club", clubSlug, "players"] });
      queryClient.invalidateQueries({ queryKey: ["session", sessionUuid, "state"] });
      setNewName("");
      setMode("roster");
      onClose();
      notify(`${created.name} added and checked in`);
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not add player", "error");
    },
  });

  function toggleId(id: number) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function handleSelectAll() {
    if (selectedIds.length === filtered.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((p) => p.id));
    }
  }

  function handleNewSubmit(e: FormEvent) {
    e.preventDefault();
    createAndCheckInMutation.mutate();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Check in players"
      description="Add club members to tonight's session or register a walk-in player."
    >
      <div className="space-y-4">
        <div className="inline-flex w-full rounded-xl bg-slate-100 dark:bg-slate-800/90 p-1">
          <button
            type="button"
            onClick={() => setMode("roster")}
            className={cn(
              "flex-1 rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer",
              mode === "roster"
                ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                : "text-slate-600 dark:text-slate-400 dark:hover:text-slate-200"
            )}
          >
            From members ({available.length})
          </button>
          <button
            type="button"
            onClick={() => setMode("new")}
            className={cn(
              "flex-1 rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer",
              mode === "new"
                ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                : "text-slate-600 dark:text-slate-400 dark:hover:text-slate-200"
            )}
          >
            New walk-in player
          </button>
        </div>

        {mode === "roster" ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400 dark:text-slate-500" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search members..."
                  className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 pl-9 pr-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none"
                />
              </div>
              {filtered.length > 0 && (
                <Button type="button" size="sm" variant="ghost" onClick={handleSelectAll}>
                  {selectedIds.length === filtered.length ? "Clear" : "Select all"}
                </Button>
              )}
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
              {isLoading ? (
                <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500">
                  Loading members...
                </div>
              ) : filtered.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  {available.length === 0
                    ? "All club members are already checked in."
                    : "No matching members."}
                </div>
              ) : (
                filtered.map((p) => {
                  const checked = selectedIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleId(p.id)}
                      className={cn(
                        "w-full flex items-center justify-between px-3.5 py-2.5 text-left transition-colors cursor-pointer",
                        checked
                          ? "bg-brand-50/70 dark:bg-brand-500/15"
                          : "hover:bg-slate-50 dark:hover:bg-slate-800/60"
                      )}
                    >
                      <PlayerChip
                        name={p.name}
                        gender={p.gender}
                        mu={p.mu}
                        skillTier={p.skill_tier}
                      />
                      <span
                        className={cn(
                          "flex h-5 w-5 items-center justify-center rounded-md border transition-colors",
                          checked
                            ? "border-brand-700 bg-brand-700 dark:border-brand-500 dark:bg-brand-600 text-white"
                            : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-transparent"
                        )}
                      >
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={selectedIds.length === 0}
                loading={checkInMutation.isPending}
                onClick={() => checkInMutation.mutate(selectedIds)}
              >
                Check in {selectedIds.length > 0 ? `(${selectedIds.length})` : ""}
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleNewSubmit} className="space-y-4">
            <Input
              label="Player name"
              name="walkin_name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Jamie Park"
              required
            />
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Select
                  label="Gender"
                  name="walkin_gender"
                  value={newGender}
                  onChange={(e) => setNewGender(e.target.value as Gender)}
                >
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </Select>
                <Input
                  label="Strength (μ)"
                  name="walkin_mu"
                  type="number"
                  step="0.5"
                  value={newMu}
                  onChange={(e) => setNewMu(e.target.value)}
                  required
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800 px-3 py-2 text-center text-[11px]">
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">10</div>
                  <div className="text-slate-500 dark:text-slate-400">Beginner</div>
                </div>
                <div className="border-x border-slate-200/70 dark:border-slate-800">
                  <div className="font-semibold text-brand-700 dark:text-brand-300 tabular-nums">25–30</div>
                  <div className="text-slate-500 dark:text-slate-400">Club average</div>
                </div>
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">45–50</div>
                  <div className="text-slate-500 dark:text-slate-400">Best player</div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={createAndCheckInMutation.isPending}>
                <UserPlus className="h-4 w-4" />
                Add & check in
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
