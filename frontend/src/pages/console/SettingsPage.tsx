import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  Link2,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  Unlink,
  Upload,
  UserMinus,
  UserPlus,
  Users,
  Webhook,
} from "lucide-react";
import { useParams } from "react-router-dom";

import { getClubInvite, rotateClubInvite, updateClubInvite } from "@/api/accounts";
import { ApiError } from "@/api/client";
import {
  disconnectMonzoWebhook,
  getClubSettings,
  listMonzoWebhookEvents,
  registerMonzoWebhook,
  rotateMonzoWebhookSecret,
  updateClubSettings,
} from "@/api/tracker";
import type { ClubSettings } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { cn, formatGbp } from "@/lib/utils";
import { ImportPlayersModal } from "./ImportPlayersModal";
import { RemoveInactivePlayersModal } from "./RemoveInactivePlayersModal";
import { ResetSigmaModal } from "./ResetSigmaModal";

type WeightKey =
  | "games_played_weight"
  | "fairness_weight"
  | "played_with_weight"
  | "played_against_weight"
  | "gender_weight"
  | "skill_difference_weight";

interface SettingsFormState {
  name: string;
  max_courts: number;
  venues: string[];
  games_played_weight: number;
  fairness_weight: number;
  played_with_weight: number;
  played_against_weight: number;
  gender_weight: number;
  skill_difference_weight: number;
  session_signups_enabled: boolean;
  payments_enabled: boolean;
  monzo_payments_enabled: boolean;
  monzo_username: string;
  default_session_price: string;
  monzo_account_id: string;
}

const WEIGHT_FIELDS: { key: WeightKey; label: string; description: string }[] = [
  {
    key: "games_played_weight",
    label: "Playtime fairness",
    description: "Prioritize waiting players who have played the fewest games.",
  },
  {
    key: "fairness_weight",
    label: "Match skill balance",
    description: "Keep win probabilities close between Team 1 and Team 2.",
  },
  {
    key: "played_with_weight",
    label: "Teammate freshness",
    description: "Avoid repeating the same partner across recent games.",
  },
  {
    key: "played_against_weight",
    label: "Opponent freshness",
    description: "Mix up opponents so players face fresh matchups.",
  },
  {
    key: "skill_difference_weight",
    label: "Intra-team skill gap",
    description: "Avoid pairing very strong and very beginner players on the same team.",
  },
  {
    key: "gender_weight",
    label: "Gender balance",
    description: "Prefer symmetric matchups (MM vs MM, FF vs FF, MF vs MF).",
  },
];

const PRESETS: { name: string; subtitle: string; weights: Record<WeightKey, number> }[] = [
  {
    name: "Balanced",
    subtitle: "Default all-round club night",
    weights: {
      games_played_weight: 25,
      fairness_weight: 10,
      played_with_weight: 7,
      played_against_weight: 4,
      skill_difference_weight: 3,
      gender_weight: 2,
    },
  },
  {
    name: "Competitive",
    subtitle: "Tighter skill & partner matching",
    weights: {
      games_played_weight: 20,
      fairness_weight: 18,
      played_with_weight: 6,
      played_against_weight: 4,
      skill_difference_weight: 8,
      gender_weight: 4,
    },
  },
  {
    name: "Social",
    subtitle: "Maximum rotation & fresh faces",
    weights: {
      games_played_weight: 30,
      fairness_weight: 6,
      played_with_weight: 12,
      played_against_weight: 8,
      skill_difference_weight: 2,
      gender_weight: 2,
    },
  },
];

function settingsToForm(settings: ClubSettings): SettingsFormState {
  const sessionSignupsEnabled = Boolean(
    settings.session_signups_enabled || settings.payments_enabled || settings.monzo_payments_enabled
  );
  const paymentsEnabled = Boolean(
    sessionSignupsEnabled && (settings.payments_enabled || settings.monzo_payments_enabled)
  );
  const monzoEnabled = Boolean(paymentsEnabled && settings.monzo_payments_enabled);
  return {
    name: settings.name,
    max_courts: settings.max_courts,
    venues: settings.venues ?? [],
    games_played_weight: settings.games_played_weight,
    fairness_weight: settings.fairness_weight,
    played_with_weight: settings.played_with_weight,
    played_against_weight: settings.played_against_weight,
    gender_weight: settings.gender_weight,
    skill_difference_weight: settings.skill_difference_weight,
    session_signups_enabled: sessionSignupsEnabled,
    payments_enabled: paymentsEnabled,
    monzo_payments_enabled: monzoEnabled,
    monzo_username: settings.monzo_username ?? "",
    default_session_price: settings.default_session_price ?? "",
    monzo_account_id: settings.monzo_account_id ?? "",
  };
}

function formatEventStatus(status: string): {
  label: string;
  tone: "brand" | "amber" | "rose" | "sky" | "neutral";
} {
  switch (status) {
    case "matched":
      return { label: "Matched", tone: "brand" };
    case "already_paid":
      return { label: "Already paid", tone: "sky" };
    case "amount_mismatch":
      return { label: "Amount mismatch", tone: "rose" };
    case "unmatched":
      return { label: "Unmatched", tone: "amber" };
    default:
      return { label: "Ignored", tone: "neutral" };
  }
}

export function SettingsPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const queryClient = useQueryClient();
  const { refreshUser } = useAuth();
  const { notify } = useToast();

  const { data: settings, isLoading } = useQuery({
    queryKey: ["club", slug, "settings"],
    queryFn: () => getClubSettings(slug),
  });

  const playerCount = settings?.player_count ?? 0;
  const playersNeedingSigmaReset = settings?.players_needing_sigma_reset ?? 0;

  const { data: clubInvite } = useQuery({
    queryKey: ["club", slug, "invite"],
    queryFn: () => getClubInvite(slug),
    retry: false,
  });

  const [form, setForm] = useState<SettingsFormState | null>(null);
  const [newVenue, setNewVenue] = useState("");
  const [venueError, setVenueError] = useState("");

  // Roster & data maintenance modal states
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [resetSigmaModalOpen, setResetSigmaModalOpen] = useState(false);
  const [removeInactiveModalOpen, setRemoveInactiveModalOpen] = useState(false);

  // Optional Monzo Developer API registration UI state (token is never persisted)
  const [monzoApiToken, setMonzoApiToken] = useState("");
  const [monzoApiAccountId, setMonzoApiAccountId] = useState("");
  const [showManualWebhookHelp, setShowManualWebhookHelp] = useState(false);
  const [showWebhookEvents, setShowWebhookEvents] = useState(false);

  const {
    data: webhookEvents = [],
    isFetching: eventsFetching,
    refetch: refetchWebhookEvents,
  } = useQuery({
    queryKey: ["club", slug, "monzo", "events"],
    queryFn: () => listMonzoWebhookEvents(slug, 15),
    enabled: showWebhookEvents && Boolean(settings?.monzo_payments_enabled),
  });

  useEffect(() => {
    if (settings) {
      setForm(settingsToForm(settings));
      setMonzoApiAccountId(settings.monzo_account_id ?? "");
    }
  }, [settings]);

  const toggleInviteMutation = useMutation({
    mutationFn: (enabled: boolean) => updateClubInvite(slug, enabled),
    onSuccess: (updated) => {
      queryClient.setQueryData(["club", slug, "invite"], updated);
      notify(updated.invite_enabled ? "Club invite link enabled" : "Club invite link disabled");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not update invite link", "error");
    },
  });

  const rotateInviteMutation = useMutation({
    mutationFn: () => rotateClubInvite(slug),
    onSuccess: (updated) => {
      queryClient.setQueryData(["club", slug, "invite"], updated);
      notify("Invite link rotated — previous link is no longer valid");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not rotate invite link", "error");
    },
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!form) throw new Error("Missing settings");
      const trimmedPrice = form.default_session_price.trim();
      return updateClubSettings(slug, {
        name: form.name,
        max_courts: form.max_courts,
        venues: form.venues,
        games_played_weight: form.games_played_weight,
        fairness_weight: form.fairness_weight,
        played_with_weight: form.played_with_weight,
        played_against_weight: form.played_against_weight,
        gender_weight: form.gender_weight,
        skill_difference_weight: form.skill_difference_weight,
        session_signups_enabled: form.session_signups_enabled,
        payments_enabled: form.session_signups_enabled && form.payments_enabled,
        monzo_payments_enabled:
          form.session_signups_enabled && form.payments_enabled && form.monzo_payments_enabled,
        monzo_username: form.monzo_username,
        default_session_price: trimmedPrice ? trimmedPrice : undefined,
        clear_default_session_price: !trimmedPrice,
        monzo_account_id: form.monzo_account_id,
      });
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(["club", slug, "settings"], updated);
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      await refreshUser();
      notify("Club settings saved");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not save settings", "error");
    },
  });

  const rotateSecretMutation = useMutation({
    mutationFn: () => rotateMonzoWebhookSecret(slug),
    onSuccess: (updated) => {
      queryClient.setQueryData(["club", slug, "settings"], updated);
      notify("Webhook URL regenerated — re-register it in Monzo if previously connected");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not regenerate webhook URL", "error");
    },
  });

  const registerWebhookMutation = useMutation({
    mutationFn: () =>
      registerMonzoWebhook(slug, {
        access_token: monzoApiToken.trim(),
        account_id: monzoApiAccountId.trim() || undefined,
      }),
    onSuccess: (res) => {
      setMonzoApiToken("");
      queryClient.invalidateQueries({ queryKey: ["club", slug, "settings"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      notify(
        res.already_registered
          ? "Webhook was already registered on this Monzo account"
          : "Monzo webhook registered successfully"
      );
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not register Monzo webhook", "error");
    },
  });

  const disconnectWebhookMutation = useMutation({
    mutationFn: () =>
      disconnectMonzoWebhook(slug, {
        access_token: monzoApiToken.trim() || undefined,
        rotate_secret: true,
      }),
    onSuccess: (updated) => {
      setMonzoApiToken("");
      queryClient.setQueryData(["club", slug, "settings"], updated);
      queryClient.invalidateQueries({ queryKey: ["club", slug, "sessions"] });
      notify("Monzo webhook disconnected");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not disconnect webhook", "error");
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  function handleAddVenue() {
    if (!form) return;
    const cleaned = newVenue.trim();
    if (!cleaned) {
      setVenueError("Enter a location name first.");
      return;
    }
    if (cleaned.length > 100) {
      setVenueError("Location name must be 100 characters or fewer.");
      return;
    }
    if (form.venues.some((v) => v.toLowerCase() === cleaned.toLowerCase())) {
      setVenueError("That location is already in your list.");
      return;
    }
    if (form.venues.length >= 50) {
      setVenueError("You can save up to 50 locations.");
      return;
    }
    setForm({ ...form, venues: [...form.venues, cleaned] });
    setNewVenue("");
    setVenueError("");
  }

  function handleVenueKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddVenue();
    }
  }

  function handleRemoveVenue(index: number) {
    if (!form) return;
    setForm({ ...form, venues: form.venues.filter((_, i) => i !== index) });
  }

  function handleMoveVenueToTop(index: number) {
    if (!form || index <= 0) return;
    const selected = form.venues[index];
    const next = [selected, ...form.venues.filter((_, i) => i !== index)];
    setForm({ ...form, venues: next });
  }

  if (isLoading || !form) {
    return (
      <div className="p-6 text-sm text-slate-400 dark:text-slate-500">Loading settings...</div>
    );
  }

  const webhookUrl = settings?.monzo_webhook_url ?? null;
  const webhookConnected = Boolean(settings?.monzo_webhook_id || settings?.monzo_last_webhook_at);
  const cleanedPreviewUser = form.monzo_username
    .trim()
    .replace(/^https?:\/\/(www\.)?monzo\.me\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0];
  const previewPrice = form.default_session_price.trim()
    ? Number(form.default_session_price).toFixed(2)
    : "8.00";

  return (
    <>
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Club Settings</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Configure your club details, saved session locations, optional Monzo payments, and
            matchmaking weights.
          </p>
        </div>

        <Button type="submit" loading={saveMutation.isPending}>
          <Save className="h-4 w-4" />
          Save changes
        </Button>
      </div>

      {/* General Details */}
      <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-5 sm:p-6 space-y-5">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">General</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Club name"
            name="club_name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />

          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
              Club join code
            </label>
            <div className="flex items-center gap-2">
              <div className="flex-1 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3.5 flex items-center text-sm font-mono text-slate-600 dark:text-slate-300">
                {slug}
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  navigator.clipboard?.writeText(slug);
                  notify("Club code copied");
                }}
              >
                <Copy className="h-4 w-4" />
                Copy
              </Button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Share this code with members so they can request to join your club.
            </p>
          </div>

          <Input
            label="Maximum courts per session"
            name="max_courts"
            type="number"
            min={1}
            max={50}
            value={form.max_courts}
            onChange={(e) => setForm({ ...form, max_courts: Number(e.target.value) || 1 })}
            required
          />
        </div>
      </section>

      {/* Member Invite Link */}
      {clubInvite && (
        <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
                <UserPlus className="h-4 w-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Member invite link
                  </h2>
                  <Badge tone={clubInvite.invite_enabled ? "brand" : "neutral"}>
                    {clubInvite.invite_enabled ? "Active" : "Disabled"}
                  </Badge>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Share this link in your club group so new players can sign up and join right
                  away. Existing accounts can still request to join with your club code.
                </p>
              </div>
            </div>

            <label className="inline-flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                name="invite_enabled"
                checked={clubInvite.invite_enabled}
                disabled={toggleInviteMutation.isPending}
                onChange={(e) => toggleInviteMutation.mutate(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-brand-700 dark:accent-brand-400 cursor-pointer"
              />
              <span>Allow invite sign-ups</span>
            </label>
          </div>

          {clubInvite.invite_enabled && clubInvite.invite_url ? (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-300 truncate">
                {clubInvite.invite_url}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(clubInvite.invite_url!);
                    notify("Invite link copied");
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy link
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={rotateInviteMutation.isPending}
                  onClick={() => rotateInviteMutation.mutate()}
                  title="Generate a new invite URL (invalidates the old link)"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Rotate
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-dashed border-slate-200 dark:border-slate-700 px-3.5 py-2.5">
              Invite link is currently disabled. Turn it on above to let new players join directly.
            </p>
          )}
        </section>
      )}

      {/* Session Locations */}
      <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
            <MapPin className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Session locations
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Saved venues appear in the dropdown when starting or editing a session. The first
              location is selected by default.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1">
            <Input
              aria-label="Add session location"
              name="new_venue"
              value={newVenue}
              onChange={(e) => {
                setNewVenue(e.target.value);
                if (venueError) setVenueError("");
              }}
              onKeyDown={handleVenueKeyDown}
              placeholder="e.g. Westway Sports Centre"
              maxLength={100}
              error={venueError || undefined}
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={handleAddVenue}
            className="sm:self-start"
          >
            <Plus className="h-4 w-4" />
            Add location
          </Button>
        </div>

        {form.venues.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
            No saved locations yet. Add your regular halls above, or add them on the fly when
            starting a session.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 overflow-hidden">
            {form.venues.map((loc, idx) => (
              <div
                key={loc}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {loc}
                  </span>
                  {idx === 0 && <Badge tone="brand">Default</Badge>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {idx > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleMoveVenueToTop(idx)}
                      aria-label={`Set ${loc} as default location`}
                      title="Set as default location"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Make default</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRemoveVenue(idx)}
                    aria-label={`Remove ${loc}`}
                    className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Cascading Sign-ups & Payments */}
      <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
            <CalendarDays className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Sign-ups &amp; payments
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Turn on advance scheduling first, then optionally enable payment tracking and Monzo.me
              links.
            </p>
          </div>
        </div>

        {/* Step 1: Future sessions & sign-ups */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Future sessions &amp; sign-ups
                </h3>
                <Badge tone={form.session_signups_enabled ? "brand" : "neutral"}>
                  {form.session_signups_enabled ? "On" : "Off"}
                </Badge>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Schedule upcoming sessions with capacity limits so members can sign up in advance.
              </p>
            </div>

            <label className="inline-flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface px-3.5 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                name="session_signups_enabled"
                checked={form.session_signups_enabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setForm({
                    ...form,
                    session_signups_enabled: checked,
                    payments_enabled: checked ? form.payments_enabled : false,
                    monzo_payments_enabled: checked ? form.monzo_payments_enabled : false,
                  });
                }}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-brand-700 dark:accent-brand-400 cursor-pointer"
              />
              <span>Enable sign-ups</span>
            </label>
          </div>

          {/* Step 2 (cascades under Step 1): Session payments */}
          <div
            className={cn(
              "ml-2 pl-4 border-l-2 space-y-4 transition-opacity",
              form.session_signups_enabled
                ? "border-brand-300 dark:border-brand-700"
                : "border-slate-200 dark:border-slate-800 opacity-60"
            )}
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <CreditCard className="h-4 w-4 mt-0.5 shrink-0 text-brand-700 dark:text-brand-300" />
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Session payments
                    </h4>
                    <Badge tone={form.payments_enabled ? "brand" : "neutral"}>
                      {form.payments_enabled ? "On" : "Off"}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Unlocks the Payments tab in Members and per-session fees. Sessions created while
                    off are automatically marked paid.
                  </p>
                </div>
              </div>

              <label
                className={cn(
                  "inline-flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface px-3.5 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 select-none shrink-0",
                  form.session_signups_enabled ? "cursor-pointer" : "cursor-not-allowed"
                )}
              >
                <input
                  type="checkbox"
                  name="payments_enabled"
                  disabled={!form.session_signups_enabled}
                  checked={form.payments_enabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm({
                      ...form,
                      payments_enabled: checked,
                      monzo_payments_enabled: checked ? form.monzo_payments_enabled : false,
                    });
                  }}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-brand-700 dark:accent-brand-400 cursor-pointer disabled:cursor-not-allowed"
                />
                <span>Enable payments</span>
              </label>
            </div>

            {form.payments_enabled && (
              <div className="space-y-5 pt-1">
                <div className="max-w-xs">
                  <Input
                    label="Default session price (£ GBP)"
                    name="default_session_price"
                    type="number"
                    min={0}
                    max={9999.99}
                    step="0.01"
                    placeholder="e.g. 8.00"
                    value={form.default_session_price}
                    onChange={(e) =>
                      setForm({ ...form, default_session_price: e.target.value })
                    }
                    hint="Pre-filled for new sessions (optional)."
                  />
                </div>

                {/* Optional Monzo.me sub-setting */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface p-4 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Monzo.me links &amp; auto-confirmation
                        </h4>
                        <Badge tone={form.monzo_payments_enabled ? "brand" : "neutral"}>
                          {form.monzo_payments_enabled ? "On" : "Optional · Off"}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Give signed-up members a pre-filled Monzo.me link and optionally confirm
                        payments automatically via webhook.
                      </p>
                    </div>

                    <label className="inline-flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 cursor-pointer select-none shrink-0">
                      <input
                        type="checkbox"
                        name="monzo_payments_enabled"
                        checked={form.monzo_payments_enabled}
                        onChange={(e) =>
                          setForm({ ...form, monzo_payments_enabled: e.target.checked })
                        }
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-brand-700 dark:accent-brand-400 cursor-pointer"
                      />
                      <span>Enable Monzo payments</span>
                    </label>
                  </div>

                  {form.monzo_payments_enabled && (
                    <div className="space-y-4 pt-1">
                      <Input
                        label="Monzo.me username"
                        name="monzo_username"
                        value={form.monzo_username}
                        onChange={(e) => setForm({ ...form, monzo_username: e.target.value })}
                        placeholder="e.g. londonbadminton"
                        hint={
                          cleanedPreviewUser
                            ? `Link preview: https://monzo.me/${cleanedPreviewUser}/${previewPrice}?d=BMT-S12P45-ALICE`
                            : "The username after monzo.me/ (or paste your full monzo.me link)."
                        }
                        required={form.monzo_payments_enabled}
                      />

                      {/* Optional Per-Club Webhook & Monzo Developer API */}
                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <Webhook className="h-4 w-4 mt-0.5 shrink-0 text-brand-700 dark:text-brand-300" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Automatic confirmation via Monzo webhook
                      </h3>
                      {webhookConnected ? (
                        <Badge tone="brand">
                          <CheckCircle2 className="h-3 w-3" />
                          Webhook connected
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Optional</Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Each club has its own dedicated webhook endpoint. Connect your club&apos;s
                      Monzo Developer account so matching payments automatically mark players as
                      paid (you can also mark players paid manually under Members → Payments).
                    </p>
                  </div>
                </div>
              </div>

              {!webhookUrl ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-dashed border-slate-200 dark:border-slate-700 px-3 py-2.5">
                  Save your changes above to generate this club&apos;s dedicated webhook endpoint.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Club webhook endpoint
                    </label>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <div className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                        {webhookUrl}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            navigator.clipboard?.writeText(webhookUrl);
                            notify("Webhook URL copied");
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy URL
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={rotateSecretMutation.isPending}
                          onClick={() => rotateSecretMutation.mutate()}
                          title="Generate a new secret webhook URL (invalidates the old URL)"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Rotate
                        </Button>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Scoped exclusively to <span className="font-mono">{slug}</span> with a
                      per-club secret token (Monzo does not sign webhooks, so the secret prevents
                      spoofed requests).
                      {settings?.monzo_last_webhook_at && (
                        <>
                          {" "}
                          Last event received:{" "}
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {new Date(settings.monzo_last_webhook_at).toLocaleString()}
                          </span>
                          .
                        </>
                      )}
                    </p>
                  </div>

                  {/* Optional one-click registration via Monzo Developer API */}
                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Register with Monzo Developer API
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Paste a temporary access token from{" "}
                          <span className="font-mono">developers.monzo.com</span> to register
                          automatically. Your token is used once and never stored.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Input
                        label="One-time Monzo access token"
                        name="monzo_access_token"
                        type="password"
                        autoComplete="off"
                        value={monzoApiToken}
                        onChange={(e) => setMonzoApiToken(e.target.value)}
                        placeholder="eyJhbGciOi..."
                      />
                      <Input
                        label="Monzo Account ID (optional)"
                        name="monzo_account_id"
                        value={monzoApiAccountId}
                        onChange={(e) => {
                          setMonzoApiAccountId(e.target.value);
                          setForm({ ...form, monzo_account_id: e.target.value });
                        }}
                        placeholder="acc_0000... (auto-detected if blank)"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={!monzoApiToken.trim()}
                        loading={registerWebhookMutation.isPending}
                        onClick={() => registerWebhookMutation.mutate()}
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Register webhook with Monzo
                      </Button>

                      {webhookConnected && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          loading={disconnectWebhookMutation.isPending}
                          onClick={() => disconnectWebhookMutation.mutate()}
                          className="text-rose-600 hover:text-rose-700 dark:text-rose-400"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          Disconnect webhook
                        </Button>
                      )}

                      {settings?.monzo_webhook_id && (
                        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                          ID: {settings.monzo_webhook_id}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Collapsible manual instructions & recent events */}
                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setShowManualWebhookHelp((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300 cursor-pointer"
                    >
                      {showManualWebhookHelp ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                      Manual registration (curl)
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowWebhookEvents((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showWebhookEvents ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                      Recent webhook events
                    </button>
                  </div>

                  {showManualWebhookHelp && (
                    <pre className="rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
{`curl -X POST "https://api.monzo.com/webhooks" \\
  -H "Authorization: Bearer $MONZO_ACCESS_TOKEN" \\
  -d "account_id=$MONZO_ACCOUNT_ID" \\
  -d "url=${webhookUrl}"`}
                    </pre>
                  )}

                  {showWebhookEvents && (
                    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Recent webhook deliveries
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => refetchWebhookEvents()}
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${eventsFetching ? "animate-spin" : ""}`}
                          />
                          Refresh
                        </Button>
                      </div>

                      {webhookEvents.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 py-2 text-center">
                          No webhook events received yet.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                          {webhookEvents.map((ev) => {
                            const statusMeta = formatEventStatus(ev.status);
                            const amountLabel =
                              ev.amount_pence != null
                                ? formatGbp(ev.amount_pence / 100)
                                : null;
                            return (
                              <div
                                key={ev.id}
                                className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                                    {amountLabel && (
                                      <span className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                                        {amountLabel}
                                      </span>
                                    )}
                                    {ev.matched_player_name && (
                                      <span className="text-slate-600 dark:text-slate-300">
                                        · {ev.matched_player_name}
                                      </span>
                                    )}
                                    {ev.event_type && (
                                      <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                                        {ev.event_type}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {ev.detail}
                                  </p>
                                  {ev.reference_text && (
                                    <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                                      Text: {ev.reference_text}
                                    </p>
                                  )}
                                </div>
                                <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                                  {new Date(ev.received_at).toLocaleString()}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Matchmaking Weights */}
      <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Matchmaking weights
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Higher weights give a factor more influence when generating upcoming matches.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {PRESETS.map((preset) => (
              <Button
                key={preset.name}
                type="button"
                size="sm"
                variant="secondary"
                title={preset.subtitle}
                onClick={() => setForm({ ...form, ...preset.weights })}
              >
                {preset.name}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-1">
          {WEIGHT_FIELDS.map(({ key, label, description }) => (
            <div
              key={key}
              className="space-y-2 rounded-xl bg-slate-50/70 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={key}
                  className="text-sm font-medium text-slate-800 dark:text-slate-200"
                >
                  {label}
                </label>
                <span className="text-sm font-semibold text-brand-800 dark:text-brand-300 tabular-nums">
                  {form[key]}
                </span>
              </div>
              <input
                id={key}
                type="range"
                min={0}
                max={40}
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
                className="w-full accent-brand-700 dark:accent-brand-400 cursor-pointer"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Members & Data Maintenance Tools */}
      <section className="rounded-2xl bg-white dark:bg-surface border border-slate-200/90 dark:border-slate-800 shadow-2xs p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Members &amp; rating tools
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Bulk-import players from JSON, reset rating variance (σ) for a new season, or clean
              up inactive players.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Import players
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload or paste a JSON export to bulk-create or update members.
              </p>
            </div>
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setImportModalOpen(true)}
              >
                <Upload className="h-3.5 w-3.5" />
                Import JSON
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Reset rating variance
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Reset σ to 4.00 across all players so ratings adapt faster at the start of a
                season.
              </p>
            </div>
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={playerCount === 0}
                onClick={() => setResetSigmaModalOpen(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset σ to 4
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Clean up inactive players
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Preview and remove players who haven&apos;t attended a session recently.
              </p>
            </div>
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={playerCount === 0}
                onClick={() => setRemoveInactiveModalOpen(true)}
                className="hover:border-rose-300 hover:text-rose-700 dark:hover:border-rose-500/40 dark:hover:text-rose-300"
              >
                <UserMinus className="h-3.5 w-3.5" />
                Remove inactive
              </Button>
            </div>
          </div>
        </div>
      </section>
    </form>

    <ImportPlayersModal
      open={importModalOpen}
      onClose={() => setImportModalOpen(false)}
      slug={slug}
    />
    <ResetSigmaModal
      open={resetSigmaModalOpen}
      onClose={() => setResetSigmaModalOpen(false)}
      slug={slug}
      playerCount={playerCount}
      playersNeedingReset={playersNeedingSigmaReset}
    />
    <RemoveInactivePlayersModal
      open={removeInactiveModalOpen}
      onClose={() => setRemoveInactiveModalOpen(false)}
      slug={slug}
    />
    </>
  );
}
