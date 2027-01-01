import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Link2,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { useParams, useSearchParams } from "react-router-dom";

import {
  linkMemberPlayer,
  listClubMemberships,
  removeClubMember,
  reviewMembership,
  updateMemberRole,
} from "@/api/accounts";
import { ApiError } from "@/api/client";
import {
  createClubPlayer,
  deleteClubPlayer,
  listClubPlayers,
  updateClubPlayer,
} from "@/api/tracker";
import type { ClubMemberAdmin, Gender, Player } from "@/api/types";
import { SkillTierIndicator } from "@/components/SkillTierIndicator";
import { Badge, GenderBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import { PaymentsTab } from "./PaymentsTab";

type MembersTab = "players" | "accounts" | "payments";

const PLAYERS_PAGE_SIZE = 25;
const ACCOUNTS_PAGE_SIZE = 25;

export function MembersPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, isAdminOf, getMembership } = useAuth();
  const { notify } = useToast();

  const isAdmin = isAdminOf(slug);
  const currentMembership = getMembership(slug);
  const paymentsEnabled = Boolean(currentMembership?.club.payments_enabled);

  const requestedTab = searchParams.get("tab");
  const tab: MembersTab = !isAdmin
    ? "players"
    : requestedTab === "accounts"
      ? "accounts"
      : requestedTab === "payments"
        ? "payments"
        : "players";

  const [search, setSearch] = useState("");
  const [genderFilter, setGenderFilter] = useState<"ALL" | Gender>("ALL");
  const [playersPageNum, setPlayersPageNum] = useState(1);

  const [accountSearch, setAccountSearch] = useState("");
  const [accountsPageNum, setAccountsPageNum] = useState(1);

  // Add / Edit Player Modal state
  const [playerModalOpen, setPlayerModalOpen] = useState(false);
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
  const [pName, setPName] = useState("");
  const [pGender, setPGender] = useState<Gender>("M");
  const [pMu, setPMu] = useState("25.00");
  const [pSigma, setPSigma] = useState("4.00");

  // Review / Link Member Modal state
  const [reviewTarget, setReviewTarget] = useState<ClubMemberAdmin | null>(null);
  const [reviewRole, setReviewRole] = useState<"member" | "admin">("member");
  const [reviewPlayerId, setReviewPlayerId] = useState<string>("");

  const trimmedPlayerSearch = search.trim();
  const trimmedAccountSearch = accountSearch.trim();

  const {
    data: playersPage,
    isLoading: loadingPlayers,
    isFetching: fetchingPlayers,
  } = useQuery({
    queryKey: [
      "club",
      slug,
      "players",
      trimmedPlayerSearch,
      genderFilter,
      playersPageNum,
      PLAYERS_PAGE_SIZE,
    ],
    queryFn: () =>
      listClubPlayers(slug, {
        q: trimmedPlayerSearch || undefined,
        gender: genderFilter === "ALL" ? undefined : genderFilter,
        page: playersPageNum,
        pageSize: PLAYERS_PAGE_SIZE,
      }),
  });

  const {
    data: membershipsPage,
    isLoading: loadingMemberships,
    isFetching: fetchingMemberships,
  } = useQuery({
    queryKey: [
      "club",
      slug,
      "memberships",
      trimmedAccountSearch,
      accountsPageNum,
      ACCOUNTS_PAGE_SIZE,
    ],
    queryFn: () =>
      listClubMemberships(slug, {
        q: trimmedAccountSearch || undefined,
        page: accountsPageNum,
        pageSize: ACCOUNTS_PAGE_SIZE,
      }),
    enabled: isAdmin,
  });

  const needsSeparatePendingQuery = Boolean(
    isAdmin &&
      membershipsPage &&
      membershipsPage.pending_count > 0 &&
      (membershipsPage.total_pages > 1 || Boolean(trimmedAccountSearch))
  );

  const { data: pendingMembershipsPage } = useQuery({
    queryKey: ["club", slug, "memberships", "pending"],
    queryFn: () => listClubMemberships(slug, { status: "pending", pageSize: 50 }),
    enabled: needsSeparatePendingQuery,
  });

  const { data: unlinkedPlayersPage } = useQuery({
    queryKey: ["club", slug, "players", "unlinked"],
    queryFn: () => listClubPlayers(slug, { unlinked: true, pageSize: 200 }),
    enabled: isAdmin && reviewTarget !== null,
  });

  const players = playersPage?.items ?? [];
  const totalPlayers = playersPage?.total ?? players.length;
  const playersTotalPages = playersPage?.total_pages ?? 1;
  const playersCurrentPage = playersPage?.page ?? playersPageNum;
  const playersHasPrev = playersPage?.has_previous ?? playersCurrentPage > 1;
  const playersHasNext = playersPage?.has_next ?? playersCurrentPage < playersTotalPages;

  const memberships = membershipsPage?.items ?? [];
  const totalMemberships = membershipsPage?.total ?? memberships.length;
  const accountsTotalPages = membershipsPage?.total_pages ?? 1;
  const accountsCurrentPage = membershipsPage?.page ?? accountsPageNum;
  const accountsHasPrev = membershipsPage?.has_previous ?? accountsCurrentPage > 1;
  const accountsHasNext = membershipsPage?.has_next ?? accountsCurrentPage < accountsTotalPages;

  const pendingRequests = needsSeparatePendingQuery
    ? (pendingMembershipsPage?.items ?? [])
    : memberships.filter((m) => m.status === "pending");
  const unlinkedPlayers = unlinkedPlayersPage?.items ?? [];
  const hasActivePlayerFilter = Boolean(trimmedPlayerSearch) || genderFilter !== "ALL";

  const handleTabChange = (next: MembersTab) => {
    const nextParams = new URLSearchParams(searchParams);
    if (next === "players") {
      nextParams.delete("tab");
    } else {
      nextParams.set("tab", next);
    }
    setSearchParams(nextParams, { replace: true });
  };

  const savePlayerMutation = useMutation({
    mutationFn: () => {
      if (editingPlayer) {
        return updateClubPlayer(slug, editingPlayer.id, {
          name: pName.trim(),
          gender: pGender,
          mu: pMu,
          sigma: pSigma,
        });
      }
      return createClubPlayer(slug, {
        name: pName.trim(),
        gender: pGender,
        mu: pMu,
        sigma: pSigma,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "settings"] });
      setPlayerModalOpen(false);
      notify(editingPlayer ? "Player updated" : "Player added to members");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not save player", "error");
    },
  });

  const deletePlayerMutation = useMutation({
    mutationFn: (playerId: number) => deleteClubPlayer(slug, playerId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "memberships"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "settings"] });
      notify("Player removed");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not delete player", "error");
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (args: {
      membershipId: number;
      action: "approve" | "reject";
      role?: "member" | "admin";
      playerId?: number | null;
    }) =>
      reviewMembership(slug, args.membershipId, {
        action: args.action,
        role: args.role,
        player_id: args.playerId,
      }),
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "memberships"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      setReviewTarget(null);
      notify(vars.action === "approve" ? "Member approved" : "Join request declined");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not review request", "error");
    },
  });

  const manageMemberMutation = useMutation({
    mutationFn: async (args: {
      member: ClubMemberAdmin;
      nextRole?: "member" | "admin";
      nextPlayerId: number | null;
    }) => {
      const canChangeRole =
        args.member.status === "approved" &&
        args.member.role !== "owner" &&
        args.member.account_id !== user?.id;
      const roleChanged =
        canChangeRole && args.nextRole !== undefined && args.nextRole !== args.member.role;
      const currentPlayerId = args.member.linked_player?.id ?? null;
      const playerChanged = args.nextPlayerId !== currentPlayerId;

      if (roleChanged && args.nextRole) {
        await updateMemberRole(slug, args.member.id, args.nextRole);
      }
      if (playerChanged) {
        await linkMemberPlayer(slug, args.member.id, args.nextPlayerId);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "memberships"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      setReviewTarget(null);
      notify("Member updated");
    },
    onError: (err) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "memberships"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      notify(err instanceof ApiError ? err.message : "Could not update member", "error");
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: (membershipId: number) => removeClubMember(slug, membershipId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "memberships"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      notify("Member removed from club");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not remove member", "error");
    },
  });

  function openAddPlayer() {
    setEditingPlayer(null);
    setPName("");
    setPGender("M");
    setPMu("25.00");
    setPSigma("4.00");
    setPlayerModalOpen(true);
  }

  function openEditPlayer(player: Player) {
    setEditingPlayer(player);
    setPName(player.name);
    setPGender(player.gender);
    setPMu(player.mu ?? "25.00");
    setPSigma(player.sigma ?? "4.00");
    setPlayerModalOpen(true);
  }

  function openReviewModal(member: ClubMemberAdmin) {
    setReviewTarget(member);
    setReviewRole(member.role === "admin" ? "admin" : "member");
    setReviewPlayerId(member.linked_player ? String(member.linked_player.id) : "");
  }

  function handleSavePlayer(e: FormEvent) {
    e.preventDefault();
    savePlayerMutation.mutate();
  }

  function handleReviewSubmit(e: FormEvent) {
    e.preventDefault();
    if (!reviewTarget) return;
    const pid = reviewPlayerId ? Number(reviewPlayerId) : null;
    if (reviewTarget.status === "pending") {
      reviewMutation.mutate({
        membershipId: reviewTarget.id,
        action: "approve",
        role: reviewRole,
        playerId: pid,
      });
    } else {
      manageMemberMutation.mutate({
        member: reviewTarget,
        nextRole: reviewRole,
        nextPlayerId: pid,
      });
    }
  }

  const linkableOptions = reviewTarget
    ? [
        ...(reviewTarget.linked_player
          ? [
              {
                id: reviewTarget.linked_player.id,
                name: `${reviewTarget.linked_player.name} (currently linked)`,
              },
            ]
          : []),
        ...unlinkedPlayers.map((p) => ({ id: p.id, name: p.name })),
      ]
    : [];

  const canEditRole =
    reviewTarget?.status === "pending" ||
    (reviewTarget?.status === "approved" &&
      reviewTarget.role !== "owner" &&
      reviewTarget.account_id !== user?.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Members</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {isAdmin
              ? paymentsEnabled
                ? "Manage club players, skill ratings, join requests, and session payments."
                : "Manage club players, adjust skill ratings, and approve member join requests."
              : "Browse club players, skill tiers, and genders."}
          </p>
        </div>

        {isAdmin && (
          <div className="flex items-center gap-2">
            <Button onClick={openAddPlayer}>
              <Plus className="h-4 w-4" />
              Add player
            </Button>
          </div>
        )}
      </div>

      {/* Pending Join Requests Alert Banner */}
      {isAdmin && pendingRequests.length > 0 && (
        <section className="rounded-2xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-amber-700 dark:text-amber-300" />
              <h2 className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                Pending join requests ({pendingRequests.length})
              </h2>
            </div>
          </div>

          <div className="space-y-2">
            {pendingRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-white dark:bg-surface border border-amber-200/60 dark:border-amber-500/20 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {req.display_name || req.email}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{req.email}</p>
                </div>

                <div className="flex items-center gap-2">
                  <Button size="sm" onClick={() => openReviewModal(req)}>
                    <Check className="h-3.5 w-3.5" />
                    Approve & Link
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      reviewMutation.mutate({ membershipId: req.id, action: "reject" })
                    }
                  >
                    <X className="h-3.5 w-3.5" />
                    Decline
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Segmented Tabs (Admin only) */}
      {isAdmin && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div
            role="tablist"
            aria-label="Members sections"
            className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/90 p-1 self-start"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "players"}
              onClick={() => handleTabChange("players")}
              className={cn(
                "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all cursor-pointer",
                tab === "players"
                  ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              )}
            >
              Players ({totalPlayers})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "accounts"}
              onClick={() => handleTabChange("accounts")}
              className={cn(
                "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all cursor-pointer",
                tab === "accounts"
                  ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              )}
            >
              Club Accounts ({totalMemberships})
            </button>
            {(paymentsEnabled || tab === "payments") && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === "payments"}
                onClick={() => handleTabChange("payments")}
                className={cn(
                  "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all cursor-pointer",
                  tab === "payments"
                    ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-slate-100"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                )}
              >
                Payments
              </button>
            )}
          </div>
        </div>
      )}

      {tab === "players" ? (
        <section className="space-y-4">
          {/* Search & Filter */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400 dark:text-slate-500" />
              <input
                type="search"
                aria-label="Search players"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPlayersPageNum(1);
                }}
                placeholder="Search players by name..."
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 pl-10 pr-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:focus:ring-brand-400/20"
              />
            </div>

            <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface p-1 self-start">
              {(["ALL", "M", "F"] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    setGenderFilter(g);
                    setPlayersPageNum(1);
                  }}
                  className={cn(
                    "rounded-lg px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
                    genderFilter === g
                      ? "bg-brand-50 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                  )}
                >
                  {g === "ALL" ? "All" : g === "M" ? "Men" : "Women"}
                </button>
              ))}
            </div>
          </div>

          {loadingPlayers ? (
            <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 text-sm text-slate-400 dark:text-slate-500">
              Loading members...
            </div>
          ) : players.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                No players found
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {!hasActivePlayerFilter
                  ? isAdmin
                    ? "Add your first club player to get started."
                    : "No club players have been added yet."
                  : "Try adjusting your search or gender filter."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
              {players.map((player) => (
                <div
                  key={player.id}
                  className="flex items-center justify-between gap-4 px-4 sm:px-5 py-3.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0 flex items-center gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <SkillTierIndicator tier={player.skill_tier} size="md" />
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {player.name}
                        </span>
                        <GenderBadge gender={player.gender} />
                        {isAdmin && player.verified && (
                          <Badge tone="brand">
                            <ShieldCheck className="h-3 w-3" />
                            Linked
                          </Badge>
                        )}
                      </div>
                      {isAdmin && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          Rating μ {player.mu ?? "—"} · σ {player.sigma ?? "—"}
                        </p>
                      )}
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditPlayer(player)}
                        aria-label={`Edit ${player.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Edit</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          if (window.confirm(`Remove ${player.name} from club members?`)) {
                            deletePlayerMutation.mutate(player.id);
                          }
                        }}
                        aria-label={`Delete ${player.name}`}
                        className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {playersTotalPages > 1 && (
            <nav
              aria-label="Players pagination"
              className="flex items-center justify-between gap-3 pt-1"
            >
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Page {playersCurrentPage} of {playersTotalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!playersHasPrev || fetchingPlayers}
                  onClick={() => setPlayersPageNum((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!playersHasNext || fetchingPlayers}
                  onClick={() => setPlayersPageNum((p) => p + 1)}
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </nav>
          )}
        </section>
      ) : tab === "accounts" ? (
        <section className="space-y-4">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <input
              type="search"
              aria-label="Search club accounts"
              value={accountSearch}
              onChange={(e) => {
                setAccountSearch(e.target.value);
                setAccountsPageNum(1);
              }}
              placeholder="Search accounts by name or email..."
              className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 pl-10 pr-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:focus:ring-brand-400/20"
            />
          </div>

          {loadingMemberships ? (
            <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-6 text-sm text-slate-400 dark:text-slate-500">
              Loading accounts...
            </div>
          ) : memberships.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-surface border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {trimmedAccountSearch ? "No matching club accounts." : "No club accounts yet."}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
              {memberships.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {m.display_name || m.email}
                      </span>
                      <Badge
                        tone={
                          m.status === "approved"
                            ? "brand"
                            : m.status === "pending"
                              ? "amber"
                              : "rose"
                        }
                      >
                        {m.status === "approved" ? m.role : m.status}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {m.email}
                      {m.linked_player
                        ? ` · Player profile: ${m.linked_player.name}`
                        : " · Not linked"}
                    </p>
                  </div>

                  {m.status === "approved" && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button size="sm" variant="secondary" onClick={() => openReviewModal(m)}>
                        <Link2 className="h-3.5 w-3.5" />
                        Manage
                      </Button>
                      {m.role !== "owner" && m.account_id !== user?.id && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={removeMemberMutation.isPending}
                          onClick={() => {
                            const label = m.display_name || m.email;
                            const extra = m.linked_player
                              ? ` Their linked player profile (${m.linked_player.name}) will stay in club members and be unlinked.`
                              : "";
                            if (window.confirm(`Remove ${label} from this club?${extra}`)) {
                              removeMemberMutation.mutate(m.id);
                            }
                          }}
                          aria-label={`Remove ${m.display_name || m.email}`}
                          className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  )}
                  {m.status === "pending" && (
                    <Button size="sm" onClick={() => openReviewModal(m)}>
                      Review request
                    </Button>
                  )}
                  {m.status === "rejected" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={removeMemberMutation.isPending}
                      onClick={() => {
                        const label = m.display_name || m.email;
                        if (window.confirm(`Remove declined request for ${label}?`)) {
                          removeMemberMutation.mutate(m.id);
                        }
                      }}
                      aria-label={`Remove ${m.display_name || m.email}`}
                      className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}

          {accountsTotalPages > 1 && (
            <nav
              aria-label="Club accounts pagination"
              className="flex items-center justify-between gap-3 pt-1"
            >
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Page {accountsCurrentPage} of {accountsTotalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!accountsHasPrev || fetchingMemberships}
                  onClick={() => setAccountsPageNum((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!accountsHasNext || fetchingMemberships}
                  onClick={() => setAccountsPageNum((p) => p + 1)}
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </nav>
          )}
        </section>
      ) : (
        <PaymentsTab slug={slug} />
      )}

      {/* Add / Edit Player Modal */}
      <Modal
        open={playerModalOpen}
        onClose={() => setPlayerModalOpen(false)}
        title={editingPlayer ? `Edit ${editingPlayer.name}` : "Add club player"}
      >
        <form onSubmit={handleSavePlayer} className="space-y-4">
          <Input
            label="Player name"
            name="player_name"
            value={pName}
            onChange={(e) => setPName(e.target.value)}
            placeholder="e.g. Sarah Lin"
            required
          />

          <Select
            label="Gender"
            name="player_gender"
            value={pGender}
            onChange={(e) => setPGender(e.target.value as Gender)}
          >
            <option value="M">Male</option>
            <option value="F">Female</option>
          </Select>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Strength (μ)"
                name="player_mu"
                type="number"
                step="0.5"
                value={pMu}
                onChange={(e) => setPMu(e.target.value)}
                required
              />
              <Input
                label="Uncertainty (σ)"
                name="player_sigma"
                type="number"
                step="0.5"
                min="0.5"
                value={pSigma}
                onChange={(e) => setPSigma(e.target.value)}
                hint="Default 4.00 — higher adapts faster."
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

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setPlayerModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savePlayerMutation.isPending}>
              {editingPlayer ? "Save changes" : "Add player"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Approve & Manage Member Modal */}
      <Modal
        open={reviewTarget !== null}
        onClose={() => setReviewTarget(null)}
        title={
          reviewTarget?.status === "pending"
            ? "Approve join request"
            : "Manage member"
        }
        description={
          reviewTarget
            ? `${reviewTarget.display_name || reviewTarget.email} (${reviewTarget.email})`
            : undefined
        }
      >
        <form onSubmit={handleReviewSubmit} className="space-y-4">
          {canEditRole && (
            <Select
              label="Club role"
              name="member_role"
              value={reviewRole}
              onChange={(e) => setReviewRole(e.target.value as "member" | "admin")}
            >
              <option value="member">Member</option>
              <option value="admin">Admin (can manage courts & sessions)</option>
            </Select>
          )}

          <Select
            label="Linked player profile"
            name="linked_player_id"
            value={reviewPlayerId}
            onChange={(e) => setReviewPlayerId(e.target.value)}
            hint="Optionally associate this account with an existing club member."
          >
            <option value="">No player profile linked</option>
            {linkableOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name}
              </option>
            ))}
          </Select>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setReviewTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={reviewMutation.isPending || manageMemberMutation.isPending}
            >
              {reviewTarget?.status === "pending" ? "Approve member" : "Save changes"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
