import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

import { DataTable } from "../../components/data-table.tsx";
import type { DataColumn } from "../../components/data-table.tsx";
import { DiscoveryExperimentLink } from "../../components/source-links.tsx";
import { unregisteredQuery } from "../../modules/telemetry/presentation/telemetry-query.ts";
import {
  dismissCandidates,
  registerCandidates,
} from "../../modules/telemetry/presentation/telemetry.functions.ts";
export const Route = createFileRoute("/_protected/unregistered")({
  loader: ({ context }) => context.queryClient.ensureQueryData(unregisteredQuery),
  component: Unregistered,
});
function Unregistered() {
  const { telemetry } = Route.useRouteContext();
  const { data } = useSuspenseQuery(unregisteredQuery);
  const client = useQueryClient();
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  async function act(ids: string[], action: "register" | "dismiss") {
    setBusy(true);
    setError("");
    setResult("");
    try {
      if (action === "register") {
        const response = await registerCandidates({ data: { ids } });
        setResult(`Registered ${response.tags.join(", ")}`);
      } else {
        const response = await dismissCandidates({ data: { ids } });
        setResult(`Dismissed ${response.count} candidates`);
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: ["unregistered"] }),
        client.invalidateQueries({ queryKey: ["register"] }),
      ]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update candidates");
    } finally {
      setBusy(false);
    }
  }
  const columns: DataColumn<(typeof data)[number]>[] = [
    { id: "kind", label: "Type", value: (unit) => unit.kind },
    { id: "serial", label: "Identity", value: (unit) => unit.canonicalId },
    { id: "catalog", label: "Catalog", value: (unit) => unit.catalog },
    { id: "sample", label: "Source", value: (unit) => unit.sampleName || "—" },
    {
      id: "experiment",
      label: "Observing experiment",
      value: () => "",
      render: (unit) => <DiscoveryExperimentLink provenance={unit.experimentProvenance} />,
    },
    {
      id: "last",
      label: "Last discovery (UTC)",
      value: (unit) => unit.lastSeenAt.toISOString().slice(0, 16).replace("T", " "),
    },
    {
      id: "action",
      label: "Actions",
      value: () => "",
      render: (unit) => (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => void act([unit.id], "register")}>
            Register
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void act([unit.id], "dismiss")}
          >
            Dismiss
          </Button>
        </div>
      ),
    },
  ];
  return (
    <main>
      <h1>Unregistered instruments</h1>
      <p className="text-sm text-muted-foreground">
        {telemetry.enabled
          ? "Telemetry discovers identities without creating inventory or measurement activity for rig-only sightings."
          : "Previously discovered instruments are retained below. New discovery is unavailable."}
      </p>
      <Input
        aria-label="Search discoveries"
        placeholder="Search identity, type or catalog…"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {result && <output>{result}</output>}
      <DataTable
        label="Unregistered instruments"
        data={data}
        columns={columns}
        filter={filter}
        selection={(selected) =>
          selected.length > 0 && (
            <>
              <Button
                size="sm"
                isLoading={busy}
                onClick={() =>
                  void act(
                    selected.map((unit) => unit.id),
                    "register",
                  )
                }
              >
                Register selected
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void act(
                    selected.map((unit) => unit.id),
                    "dismiss",
                  )
                }
              >
                Dismiss selected
              </Button>
            </>
          )
        }
      />
    </main>
  );
}
