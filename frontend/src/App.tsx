import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/api/client";

type HealthResponse = {
  status: string;
};

export default function App() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["health"],
    queryFn: () => apiFetch<HealthResponse>("/api/health"),
  });

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-sm border border-slate-200 space-y-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Wai Badminton Tracker
          </h1>
          <p className="text-sm text-slate-500">
            v2 skeleton — multi-club platform
          </p>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <span className="text-slate-600">API Status</span>
          {isLoading ? (
            <span className="text-slate-400">Checking...</span>
          ) : isError ? (
            <span className="font-medium text-rose-600">Offline</span>
          ) : (
            <span className="font-medium text-emerald-600">{data?.status}</span>
          )}
        </div>
      </div>
    </main>
  );
}
