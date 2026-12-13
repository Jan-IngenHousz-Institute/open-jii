import { useHotkey } from "@tanstack/react-hotkeys";
import { useDebouncedCallback } from "@tanstack/react-pacer";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";

import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Input } from "@repo/ui/components/input";

import { DataTable } from "../../../components/data-table.tsx";
import type { DataColumn } from "../../../components/data-table.tsx";
import { Choice } from "../../../components/ui/choice.tsx";
import { WorkflowDialog } from "../../../components/workflow-dialog.tsx";
import { captureAnalytics } from "../../../modules/analytics/presentation/analytics-client.ts";
import {
  assetFilters,
  filterUnits,
  statuses,
} from "../../../modules/equipment/core/models/workflow.ts";
import type { Workflow } from "../../../modules/equipment/core/models/workflow.ts";
import { locationLabel } from "../../../modules/equipment/core/rules/locations.ts";
import { downloadCsv } from "../../../modules/equipment/presentation/csv.functions.ts";
import { registerQuery } from "../../../modules/equipment/presentation/register-query.ts";
import type { Unit } from "../../../modules/equipment/presentation/register-query.ts";
export const Route = createFileRoute("/_protected/assets/")({
  validateSearch: assetFilters,
  loader: ({ context }) => context.queryClient.ensureQueryData(registerQuery),
  component: Assets,
});
const columns: DataColumn<Unit>[] = [
  {
    id: "tag",
    label: "Asset",
    value: (unit) => unit.assetTag,
    render: (unit) => (
      <Link
        className="font-medium text-primary hover:underline"
        to="/assets/$tag"
        params={{ tag: unit.assetTag }}
      >
        {unit.assetTag}
      </Link>
    ),
  },
  { id: "type", label: "Type", value: (unit) => unit.typeName },
  { id: "serial", label: "Serial", value: (unit) => unit.serialNumber },
  {
    id: "status",
    label: "Status",
    value: (unit) => unit.status,
    render: (unit) => <Badge variant="secondary">{unit.status}</Badge>,
  },
  { id: "holder", label: "Holder", value: (unit) => unit.holder || "—" },
  { id: "project", label: "Project", value: (unit) => unit.project || "—" },
  { id: "location", label: "Location", value: (unit) => unit.location || "—" },
  { id: "activity", label: "Activity", value: (unit) => unit.activity },
  {
    id: "attention",
    label: "Attention",
    value: (unit) => unit.attention.join(", "),
  },
];
function Assets() {
  const { data } = useSuspenseQuery(registerQuery);
  const filters = Route.useSearch();
  const navigate = Route.useNavigate();
  const [search, setSearch] = useState(filters.q);
  const searchInput = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line react/set-state-in-effect -- Sync the draft with navigation. Test browser history during an unsubmitted search before replacing this reset.
  useEffect(() => setSearch(filters.q), [filters.q]);
  const debounce = useDebouncedCallback(
    (q: string) => navigate({ search: (previous) => ({ ...previous, q }), replace: true }),
    { wait: 250 },
  );
  useHotkey("/", () => searchInput.current?.focus(), {
    meta: { name: "Search assets" },
  });
  const [dialog, setDialog] = useState<{
    action: Workflow["action"];
    tags: string[];
  } | null>(null);
  const units = useMemo(() => filterUnits(data.assets, filters, false), [data.assets, filters]);
  const lastSearch = useRef("");
  useEffect(() => {
    if (filters.q.trim() && filters.q !== lastSearch.current) {
      captureAnalytics("search_used", {
        surface: "register",
        result_count: filterUnits(data.assets, filters).length,
      });
    }
    lastSearch.current = filters.q;
  }, [data.assets, filters]);
  return (
    <main>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>Assets</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Identity, custody and attention across the institute.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={async () => {
              const csv = await downloadCsv({ data: filters });
              const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
              const link = document.createElement("a");
              link.href = url;
              link.download = "instrument-register.csv";
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            Export CSV
          </Button>
          <Button variant="outline" onClick={() => setDialog({ action: "registerKit", tags: [] })}>
            Register kit
          </Button>
          <Button onClick={() => setDialog({ action: "register", tags: [] })}>
            Register asset
          </Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input
          ref={searchInput}
          aria-label="Search tag or serial"
          placeholder="Search tag or serial… /"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            debounce(event.target.value);
          }}
        />
        <Choice
          label="Type"
          value={filters.type}
          onChange={(type) => navigate({ search: (previous) => ({ ...previous, type }) })}
          options={[
            { value: "", label: "All types" },
            ...data.types.map((type) => ({
              value: type.key,
              label: type.name,
            })),
          ]}
        />
        <Choice
          label="Status"
          value={filters.status}
          onChange={(status) =>
            navigate({
              search: (previous) => assetFilters.parse({ ...previous, status }),
            })
          }
          options={[
            { value: "", label: "All statuses" },
            ...statuses.map((status) => ({ value: status, label: status })),
          ]}
        />
        <Choice
          label="Holder"
          value={filters.holder}
          onChange={(holder) => navigate({ search: (previous) => ({ ...previous, holder }) })}
          options={[
            { value: "", label: "All holders" },
            ...data.people.map((person) => ({
              value: person.id,
              label: person.name,
            })),
          ]}
        />
        <Choice
          label="Project"
          value={filters.project}
          onChange={(project) => navigate({ search: (previous) => ({ ...previous, project }) })}
          options={[
            { value: "", label: "All projects" },
            ...data.projects.map((project) => ({
              value: project.id,
              label: project.name,
            })),
          ]}
        />
        <Choice
          label="Location"
          value={filters.location}
          onChange={(location) => navigate({ search: (previous) => ({ ...previous, location }) })}
          options={[
            { value: "", label: "All locations" },
            ...data.locations.map((place) => ({
              value: place.id,
              label: locationLabel(place),
            })),
          ]}
        />
        <label htmlFor="attention-filter" className="flex items-center gap-2 text-sm">
          <Checkbox
            id="attention-filter"
            checked={filters.attention}
            onCheckedChange={(value) =>
              navigate({
                search: (previous) => ({ ...previous, attention: !!value }),
              })
            }
          />
          Needs attention
        </label>
      </div>
      <DataTable
        label="Equipment inventory"
        data={units}
        columns={columns}
        filter={filters.q}
        filterColumns={["tag", "serial"]}
        virtual
        selection={(selected) => (
          <>
            {selected.length > 0 && (
              <>
                <Button size="sm" variant="outline" asChild>
                  <Link to="/labels" search={{ tags: selected.map((unit) => unit.assetTag) }}>
                    Labels
                  </Link>
                </Button>
                <Button
                  size="sm"
                  data-attr="checkout"
                  onClick={() =>
                    setDialog({
                      action: "allocate",
                      tags: selected.map((unit) => unit.assetTag),
                    })
                  }
                >
                  Allocate
                </Button>
                <Button
                  size="sm"
                  data-attr="return"
                  variant="outline"
                  onClick={() =>
                    setDialog({
                      action: "return",
                      tags: selected.map((unit) => unit.assetTag),
                    })
                  }
                >
                  Return
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setDialog({
                      action: "move",
                      tags: selected.map((unit) => unit.assetTag),
                    })
                  }
                >
                  Move
                </Button>
              </>
            )}
          </>
        )}
      />
      {dialog && (
        <WorkflowDialog
          key={dialog.action}
          {...dialog}
          register={data}
          close={() => setDialog(null)}
        />
      )}
    </main>
  );
}
