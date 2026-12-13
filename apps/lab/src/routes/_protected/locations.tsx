import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

import { DataTable } from "../../components/data-table.tsx";
import type { DataColumn } from "../../components/data-table.tsx";
import { WorkflowDialog } from "../../components/workflow-dialog.tsx";
import { registerQuery } from "../../modules/equipment/presentation/register-query.ts";
export const Route = createFileRoute("/_protected/locations")({
  validateSearch: z.object({ q: z.string().catch("") }),
  loader: ({ context }) => context.queryClient.ensureQueryData(registerQuery),
  component: Locations,
});
interface LocationRow {
  id: string;
  name: string;
  address: string;
  kind: string;
  units: number;
}
const columns: DataColumn<LocationRow>[] = [
  { id: "name", label: "Location", value: (row) => row.name },
  { id: "address", label: "Address", value: (row) => row.address },
  { id: "kind", label: "Kind", value: (row) => row.kind },
  { id: "units", label: "Units", value: (row) => row.units },
];
function Locations() {
  const { data } = useSuspenseQuery(registerQuery);
  const { session } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [open, setOpen] = useState(false);
  const rows = useMemo(
    () =>
      data.locations.map((place) => ({
        ...place,
        units: data.assets.filter((unit) => unit.currentLocationId === place.id).length,
      })),
    [data],
  );
  return (
    <main>
      <div className="flex items-center justify-between gap-3">
        <h1>Locations</h1>
        {session.user.role === "admin" && (
          <Button onClick={() => setOpen(true)}>Add location</Button>
        )}
      </div>
      <Input
        aria-label="Filter locations"
        value={search.q}
        placeholder="Filter locations…"
        onChange={(event) => navigate({ search: { q: event.target.value }, replace: true })}
      />
      <DataTable
        label="Equipment locations"
        data={rows}
        columns={columns}
        filter={search.q}
        selection={(selected) => (
          <span className="text-xs text-muted-foreground">
            {selected.reduce((total, row) => total + row.units, 0)} units in selection
          </span>
        )}
      />
      {open && (
        <WorkflowDialog action="createLocation" register={data} close={() => setOpen(false)} />
      )}
    </main>
  );
}
