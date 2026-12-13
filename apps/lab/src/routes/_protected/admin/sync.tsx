import { useThrottledCallback } from "@tanstack/react-pacer";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";

import { DataTable } from "../../../components/data-table.tsx";
import type { DataColumn } from "../../../components/data-table.tsx";
import { FleetFreshness } from "../../../components/fleet-freshness.tsx";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions.ts";
import { syncRunsQuery } from "../../../modules/telemetry/presentation/telemetry-query.ts";
import { syncNow } from "../../../modules/telemetry/presentation/telemetry.functions.ts";
export const Route = createFileRoute("/_protected/admin/sync")({
  beforeLoad: () => ensureAdmin(),
  loader: ({ context }) => context.queryClient.ensureQueryData(syncRunsQuery),
  component: Sync,
});
function Sync() {
  const { telemetry } = Route.useRouteContext();
  const { data } = useSuspenseQuery(syncRunsQuery);
  const client = useQueryClient();
  const sourceRun = data.find((run) => run.stats.sourceRefreshedAt !== undefined);
  const sourceStats = sourceRun?.stats;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useThrottledCallback(
    async () => {
      setBusy(true);
      setError("");
      try {
        await syncNow();
        await Promise.all([
          client.invalidateQueries({ queryKey: ["sync-runs"] }),
          client.invalidateQueries({ queryKey: ["register"] }),
          client.invalidateQueries({ queryKey: ["unregistered"] }),
        ]);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Sync could not start");
      } finally {
        setBusy(false);
      }
    },
    { wait: 10000, leading: true, trailing: false },
  );
  const columns: DataColumn<(typeof data)[number]>[] = [
    {
      id: "time",
      label: "Started (UTC)",
      value: (run) => run.startedAt.toISOString().slice(0, 19).replace("T", " "),
    },
    {
      id: "status",
      label: "Status",
      value: (run) => run.status,
      render: (run) => (
        <Badge variant={run.status === "failed" ? "destructive" : "secondary"}>{run.status}</Badge>
      ),
    },
    {
      id: "stats",
      label: "Results",
      value: (run) =>
        Object.entries(run.stats)
          .filter(([key]) => !key.startsWith("source"))
          .map(([key, value]) => `${key}: ${value}`)
          .join(" · "),
    },
    { id: "error", label: "Error", value: (run) => run.error || "—" },
  ];
  return (
    <main>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Telemetry sync</h1>
        <Button disabled={!telemetry.enabled} isLoading={busy} onClick={() => run()}>
          Sync now
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {!telemetry.enabled ? (
          "Past sync runs, if any, are retained below."
        ) : (
          <>
            Read-only shared fleet discovery and reconciliation. Runs share a database lock; an
            overlapping run is skipped. Measurements count distinct gateway-scoped acquisitions per
            instrument; paired trace and spectrum records count once.
          </>
        )}
      </p>
      {telemetry.enabled && <FleetFreshness stats={sourceStats} />}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <DataTable label="Telemetry sync runs" data={data} columns={columns} />
    </main>
  );
}
