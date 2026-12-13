import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { z } from "zod";

import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

import { DataTable } from "../../components/data-table.tsx";
import type { DataColumn } from "../../components/data-table.tsx";
import { Choice } from "../../components/ui/choice.tsx";
import { WorkflowDialog } from "../../components/workflow-dialog.tsx";
import type { Workflow } from "../../modules/equipment/core/models/workflow.ts";
import { registerQuery } from "../../modules/equipment/presentation/register-query.ts";
import type { Unit } from "../../modules/equipment/presentation/register-query.ts";
export const Route = createFileRoute("/_protected/allocations")({
  validateSearch: z.object({
    group: z.enum(["holder", "project"]).catch("holder"),
    q: z.string().catch(""),
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(registerQuery),
  component: Allocations,
});
const columns: DataColumn<Unit>[] = [
  {
    id: "tag",
    label: "Asset",
    value: (unit) => unit.assetTag,
    render: (unit) => (
      <Link className="text-primary" to="/assets/$tag" params={{ tag: unit.assetTag }}>
        {unit.assetTag}
      </Link>
    ),
  },
  { id: "holder", label: "Holder", value: (unit) => unit.holder },
  { id: "project", label: "Project", value: (unit) => unit.project || "—" },
  { id: "location", label: "Location", value: (unit) => unit.location },
  {
    id: "due",
    label: "Expected return",
    value: (unit) => unit.allocation?.expectedEndAt?.toISOString().slice(0, 10) ?? "Indefinite",
    render: (unit) => (
      <span>
        {unit.allocation?.expectedEndAt?.toISOString().slice(0, 10) ?? "Indefinite"}{" "}
        {unit.attention.includes("Overdue") && <Badge variant="destructive">Overdue</Badge>}
      </span>
    ),
  },
];
function Allocations() {
  const { data } = useSuspenseQuery(registerQuery);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [dialog, setDialog] = useState<{
    action: Workflow["action"];
    tags: string[];
  } | null>(null);
  const groups = useMemo(() => {
    const groups = new Map<string, Unit[]>();
    for (const unit of data.assets.filter((unit) => unit.allocation)) {
      const name = search.group === "holder" ? unit.holder : unit.project || "No project";
      groups.set(name, [...(groups.get(name) ?? []), unit]);
    }
    return [...groups];
  }, [data.assets, search.group]);
  return (
    <main>
      <h1>Allocations</h1>
      <div className="max-w-xs">
        <Choice
          label="Group allocations"
          value={search.group}
          onChange={(group) =>
            navigate({
              search: {
                ...search,
                group: group === "project" ? "project" : "holder",
              },
            })
          }
          options={[
            { value: "holder", label: "Group by holder" },
            { value: "project", label: "Group by project" },
          ]}
        />
      </div>
      <Input
        aria-label="Filter allocations"
        placeholder="Filter allocations…"
        value={search.q}
        onChange={(event) =>
          navigate({
            search: { ...search, q: event.target.value },
            replace: true,
          })
        }
      />
      {groups.map(([name, units]) => (
        <section key={name} className="space-y-3">
          <h2>{name}</h2>
          <DataTable
            label={`Allocations for ${name}`}
            data={units}
            columns={columns}
            filter={search.q}
            selection={(selected) =>
              selected.length > 0 && (
                <Button
                  size="sm"
                  onClick={() =>
                    setDialog({
                      action: "return",
                      tags: selected.map((unit) => unit.assetTag),
                    })
                  }
                >
                  Return selected
                </Button>
              )
            }
          />
        </section>
      ))}
      {groups.length === 0 && <p className="text-muted-foreground">No active allocations.</p>}
      {dialog && <WorkflowDialog {...dialog} register={data} close={() => setDialog(null)} />}
    </main>
  );
}
