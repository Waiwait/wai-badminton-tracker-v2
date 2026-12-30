import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Save, SlidersHorizontal } from "lucide-react";
import { useParams } from "react-router-dom";

import { ApiError } from "@/api/client";
import { getClubSettings, updateClubSettings } from "@/api/tracker";
import type { ClubSettings } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";

type WeightKey =
  | "games_played_weight"
  | "fairness_weight"
  | "played_with_weight"
  | "played_against_weight"
  | "gender_weight"
  | "skill_difference_weight";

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

export function SettingsPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const queryClient = useQueryClient();
  const { refreshUser } = useAuth();
  const { notify } = useToast();

  const { data: settings, isLoading } = useQuery({
    queryKey: ["club", slug, "settings"],
    queryFn: () => getClubSettings(slug),
  });

  const [form, setForm] = useState<Omit<ClubSettings, "id" | "slug"> | null>(null);

  useEffect(() => {
    if (settings) {
      setForm({
        name: settings.name,
        max_courts: settings.max_courts,
        timezone: settings.timezone,
        games_played_weight: settings.games_played_weight,
        fairness_weight: settings.fairness_weight,
        played_with_weight: settings.played_with_weight,
        played_against_weight: settings.played_against_weight,
        gender_weight: settings.gender_weight,
        skill_difference_weight: settings.skill_difference_weight,
      });
    }
  }, [settings]);

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!form) throw new Error("Missing settings");
      return updateClubSettings(slug, form);
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(["club", slug, "settings"], updated);
      await refreshUser();
      notify("Club settings saved");
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not save settings", "error");
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    saveMutation.mutate();
  }

  if (isLoading || !form) {
    return (
      <div className="p-6 text-sm text-slate-400 dark:text-slate-500">Loading settings...</div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Club Settings</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Configure your club details and tune matchmaking weights.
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

          <Input
            label="Timezone"
            name="timezone"
            value={form.timezone}
            onChange={(e) => setForm({ ...form, timezone: e.target.value })}
            placeholder="Europe/London"
            required
          />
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
    </form>
  );
}
