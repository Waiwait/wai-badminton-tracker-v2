import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Trophy } from "lucide-react";

import type { Court } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { PlayerChip } from "./PlayerChip";

interface ScoreMatchModalProps {
  court: Court | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (matchId: number, team1Score: number, team2Score: number) => void;
}

const QUICK_SCORES = [21, 19, 15, 0];

export function ScoreMatchModal({
  court,
  submitting,
  onClose,
  onSubmit,
}: ScoreMatchModalProps) {
  const [score1, setScore1] = useState("21");
  const [score2, setScore2] = useState("");

  useEffect(() => {
    if (court) {
      setScore1("21");
      setScore2("");
    }
  }, [court]);

  const match = court?.match ?? null;
  const s1 = score1 === "" ? NaN : Number(score1);
  const s2 = score2 === "" ? NaN : Number(score2);
  const valid =
    !Number.isNaN(s1) &&
    !Number.isNaN(s2) &&
    Number.isInteger(s1) &&
    Number.isInteger(s2) &&
    s1 >= 0 &&
    s1 <= 30 &&
    s2 >= 0 &&
    s2 <= 30;

  const isCancelled = valid && s1 < 10 && s2 < 10;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!match || !valid) return;
    onSubmit(match.id, s1, s2);
  }

  return (
    <Modal
      open={Boolean(court && match)}
      onClose={onClose}
      title={court ? `Finish match · Court ${court.number}` : "Finish match"}
      description="Enter final game scores (0–30). Scores below 10–10 record a cancelled match."
    >
      {match && (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-2 gap-4">
            {/* Team 1 */}
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-100 dark:border-slate-800 p-3.5 space-y-3">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Team 1
                </div>
                {match.team1.map((p) => (
                  <PlayerChip key={p.id} name={p.name} gender={p.gender} className="w-full" />
                ))}
              </div>

              <input
                type="number"
                aria-label="Team 1 score"
                min={0}
                max={30}
                value={score1}
                onChange={(e) => setScore1(e.target.value)}
                placeholder="21"
                required
                className="w-full h-14 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface text-center font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:focus:ring-brand-400/20"
              />

              <div className="flex flex-wrap gap-1 justify-center">
                {QUICK_SCORES.map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setScore1(String(val))}
                    className="rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-brand-500 hover:text-brand-700 dark:hover:border-brand-400 dark:hover:text-brand-300 cursor-pointer tabular-nums"
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>

            {/* Team 2 */}
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-100 dark:border-slate-800 p-3.5 space-y-3">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Team 2
                </div>
                {match.team2.map((p) => (
                  <PlayerChip key={p.id} name={p.name} gender={p.gender} className="w-full" />
                ))}
              </div>

              <input
                type="number"
                aria-label="Team 2 score"
                min={0}
                max={30}
                value={score2}
                onChange={(e) => setScore2(e.target.value)}
                placeholder="18"
                autoFocus
                required
                className="w-full h-14 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-surface text-center font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums focus:border-brand-600 dark:focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:focus:ring-brand-400/20"
              />

              <div className="flex flex-wrap gap-1 justify-center">
                {QUICK_SCORES.map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setScore2(String(val))}
                    className="rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-brand-500 hover:text-brand-700 dark:hover:border-brand-400 dark:hover:text-brand-300 cursor-pointer tabular-nums"
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Live outcome preview */}
          {valid && (
            <div
              className={
                isCancelled
                  ? "flex items-center gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200/70 dark:border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200"
                  : "flex items-center gap-2.5 rounded-xl bg-brand-50 dark:bg-brand-500/15 border border-brand-200/70 dark:border-brand-500/30 px-3.5 py-2.5 text-xs text-brand-900 dark:text-brand-200"
              }
            >
              {isCancelled ? (
                <>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    Below 10 points — match will be marked <strong>cancelled</strong> (ratings and
                    game counts unchanged).
                  </span>
                </>
              ) : s1 === s2 ? (
                <span>
                  Draw recorded ({s1} – {s2}).
                </span>
              ) : (
                <>
                  <Trophy className="h-4 w-4 shrink-0 text-brand-700 dark:text-brand-400" />
                  <span>
                    <strong>{s1 > s2 ? "Team 1" : "Team 2"}</strong> wins {s1} – {s2} · ratings
                    will update automatically.
                  </span>
                </>
              )}
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={submitting}
              onClick={() => onSubmit(match.id, 0, 0)}
              className="text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
            >
              Cancel match (0–0)
            </Button>

            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>
                Back
              </Button>
              <Button type="submit" disabled={!valid} loading={submitting}>
                {isCancelled ? "Record cancelled" : "Confirm score"}
              </Button>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
