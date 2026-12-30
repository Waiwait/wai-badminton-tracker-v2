import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/Button";

export function SummaryPlaceholderPage() {
  const { uuid } = useParams<{ uuid: string }>();
  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-canvas">
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 shadow-xs space-y-4">
        <h1 className="text-lg font-bold text-slate-900">Session Summary</h1>
        <p className="text-sm text-slate-500">
          Leaderboard for session <span className="font-mono text-xs">{uuid}</span> coming in Part 2.
        </p>
        <Link to="/onboarding">
          <Button variant="secondary">
            <ArrowLeft className="h-4 w-4" />
            Back to console
          </Button>
        </Link>
      </div>
    </main>
  );
}
