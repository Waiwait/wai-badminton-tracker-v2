import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, FileUp } from "lucide-react";

import { ApiError } from "@/api/client";
import { importClubPlayers } from "@/api/tracker";
import type { PlayerBulkImportResult, PlayerImportItem } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

interface ImportPlayersModalProps {
  open: boolean;
  onClose: () => void;
  slug: string;
}

interface ParsedPlayersResult {
  players: PlayerImportItem[];
  error: string | null;
}

function parsePlayersJson(raw: string): ParsedPlayersResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { players: [], error: null };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { players: [], error: "Invalid JSON. Check the file or pasted text." };
  }

  let list: unknown;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (
    parsed !== null &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { players?: unknown }).players)
  ) {
    list = (parsed as { players: unknown[] }).players;
  } else {
    return {
      players: [],
      error: 'Expected a JSON array or an object with a "players" array.',
    };
  }

  if ((list as unknown[]).length === 0) {
    return { players: [], error: "No players found in the JSON." };
  }

  const players: PlayerImportItem[] = [];
  for (let i = 0; i < (list as unknown[]).length; i++) {
    const entry = (list as unknown[])[i];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      return { players: [], error: `Entry #${i + 1} must be a JSON object.` };
    }
    const obj = entry as Record<string, unknown>;
    if (typeof obj.name !== "string") {
      return { players: [], error: `Entry #${i + 1} is missing a string "name" field.` };
    }
    players.push({
      name: obj.name,
      gender: typeof obj.gender === "string" ? obj.gender : "M",
      mu:
        typeof obj.mu === "string" || typeof obj.mu === "number"
          ? obj.mu
          : obj.mu === null || obj.mu === undefined
            ? null
            : String(obj.mu),
      sigma:
        typeof obj.sigma === "string" || typeof obj.sigma === "number"
          ? obj.sigma
          : obj.sigma === null || obj.sigma === undefined
            ? null
            : String(obj.sigma),
    });
  }

  return { players, error: null };
}

function formatImportSummary(res: PlayerBulkImportResult): string {
  const parts: string[] = [];
  if (res.created > 0) parts.push(`${res.created} added`);
  if (res.updated > 0) parts.push(`${res.updated} updated`);
  if (res.skipped > 0) parts.push(`${res.skipped} skipped`);
  if (res.errors.length > 0) parts.push(`${res.errors.length} failed`);
  return parts.length > 0 ? `Import complete: ${parts.join(", ")}` : "No players changed";
}

export function ImportPlayersModal({ open, onClose, slug }: ImportPlayersModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [rawJson, setRawJson] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [onDuplicate, setOnDuplicate] = useState<"skip" | "update">("skip");
  const [lastResult, setLastResult] = useState<PlayerBulkImportResult | null>(null);

  const parsed = useMemo(() => parsePlayersJson(rawJson), [rawJson]);

  const importMutation = useMutation({
    mutationFn: () =>
      importClubPlayers(slug, {
        players: parsed.players,
        on_duplicate: onDuplicate,
      }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["club", slug, "players"] });
      queryClient.invalidateQueries({ queryKey: ["club", slug, "settings"] });
      notify(formatImportSummary(result));
      if (result.errors.length === 0) {
        handleClose();
      } else {
        setLastResult(result);
      }
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : "Could not import players", "error");
    },
  });

  function handleClose() {
    setRawJson("");
    setFileName(null);
    setOnDuplicate("skip");
    setLastResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    onClose();
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setLastResult(null);
    const text = await file.text();
    setRawJson(text);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (parsed.error || parsed.players.length === 0) return;
    importMutation.mutate();
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Import players from JSON"
      description="Upload a JSON file exported from v1 (/export-players/) or paste the JSON below."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="import_players_file"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            JSON file
          </label>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              id="import_players_file"
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp className="h-3.5 w-3.5" />
              Choose .json file
            </Button>
            {fileName && (
              <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {fileName}
              </span>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="import_players_json"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Or paste JSON
          </label>
          <textarea
            id="import_players_json"
            name="import_players_json"
            rows={7}
            value={rawJson}
            onChange={(e) => {
              setRawJson(e.target.value);
              setLastResult(null);
            }}
            placeholder='{"players": [{"name": "Alice", "gender": "F", "mu": "28.50", "sigma": "4.00"}]}'
            className="block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 px-3.5 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:focus:ring-brand-400/20"
          />
          {parsed.error && (
            <p className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {parsed.error}
            </p>
          )}
          {!parsed.error && parsed.players.length > 0 && (
            <div className="rounded-xl border border-brand-200/80 dark:border-brand-500/25 bg-brand-50/70 dark:bg-brand-500/10 px-3.5 py-2.5 space-y-1.5">
              <p className="flex items-center gap-1.5 text-xs font-medium text-brand-900 dark:text-brand-200">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                Ready to import {parsed.players.length} player
                {parsed.players.length === 1 ? "" : "s"}
              </p>
              <div className="max-h-28 overflow-y-auto text-xs text-slate-600 dark:text-slate-300 space-y-0.5 tabular-nums">
                {parsed.players.slice(0, 20).map((p, idx) => (
                  <div key={`${p.name}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="truncate">{p.name.trim() || "(empty name)"}</span>
                    <span className="shrink-0 text-slate-400 dark:text-slate-500">
                      {p.gender ?? "M"} · μ {p.mu ?? "25.00"} · σ {p.sigma ?? "4.00"}
                    </span>
                  </div>
                ))}
                {parsed.players.length > 20 && (
                  <p className="text-slate-400 dark:text-slate-500 pt-0.5">
                    +{parsed.players.length - 20} more...
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        <Select
          label="If a player name already exists"
          name="on_duplicate"
          value={onDuplicate}
          onChange={(e) => setOnDuplicate(e.target.value as "skip" | "update")}
        >
          <option value="skip">Skip existing players (keep current ratings)</option>
          <option value="update">Update existing players (overwrite gender, μ, σ)</option>
        </Select>

        {lastResult && lastResult.errors.length > 0 && (
          <div className="rounded-xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-3 space-y-1.5">
            <p className="text-xs font-semibold text-amber-950 dark:text-amber-200">
              {formatImportSummary(lastResult)}
            </p>
            <ul className="max-h-28 overflow-y-auto text-xs text-amber-900 dark:text-amber-300 space-y-0.5 list-disc pl-4">
              {lastResult.errors.map((err) => (
                <li key={`${err.index}-${err.name}`}>
                  #{err.index + 1} {err.name || "(unnamed)"}: {err.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={handleClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={Boolean(parsed.error) || parsed.players.length === 0}
            loading={importMutation.isPending}
          >
            Import {parsed.players.length > 0 ? `(${parsed.players.length})` : ""}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
