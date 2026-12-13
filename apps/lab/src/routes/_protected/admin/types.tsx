import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";

import { DataTable } from "../../../components/data-table.tsx";
import type { DataColumn } from "../../../components/data-table.tsx";
import { WorkflowDialog } from "../../../components/workflow-dialog.tsx";
import { kitMappingNoticesQuery } from "../../../modules/equipment/presentation/kit-rules-query.ts";
import { registerQuery } from "../../../modules/equipment/presentation/register-query.ts";
import type { Register } from "../../../modules/equipment/presentation/register-query.ts";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions.ts";
export const Route = createFileRoute("/_protected/admin/types")({
  beforeLoad: () => ensureAdmin(),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(registerQuery),
      context.queryClient.ensureQueryData(kitMappingNoticesQuery),
    ]),
  component: Types,
});
const columns: DataColumn<Register["types"][number]>[] = [
  { id: "name", label: "Type", value: (row) => row.name },
  { id: "key", label: "Key", value: (row) => row.key },
  { id: "prefix", label: "Label prefix", value: (row) => row.labelPrefix },
  {
    id: "kitRole",
    label: "Kit role",
    value: (row) =>
      row.kitRole === "child" ? "Kit child" : row.kitRole === "gateway" ? "Gateway" : "None",
  },
  {
    id: "window",
    label: "Activity window",
    value: (row) => (row.activityWindowHours ? `${row.activityWindowHours} hours` : "Manual"),
  },
  {
    id: "schema",
    label: "Field schema",
    value: (row) => JSON.stringify(row.fieldSchema),
  },
];
function Types() {
  const { data } = useSuspenseQuery(registerQuery);
  const { data: mappingNotices } = useSuspenseQuery(kitMappingNoticesQuery);
  const [open, setOpen] = useState(false);
  const [editingType, setEditingType] = useState<Register["types"][number] | null>(null);
  return (
    <main>
      <div className="flex items-center justify-between gap-3">
        <h1>Asset types</h1>
        <Button onClick={() => setOpen(true)}>Add type</Button>
      </div>
      {mappingNotices.length > 0 && (
        <section
          className="my-4 space-y-2 rounded-md border p-4 text-sm"
          aria-label="Unmapped kit rules"
        >
          <h2 className="font-medium">Kit rules need a catalogue mapping</h2>
          <Link to="/admin/kit-rules" className="inline-block underline">
            Map kit rules
          </Link>
          <ul className="list-inside list-disc">
            {mappingNotices.map((row) => (
              <li key={row.key}>
                {row.key}: {row.notice}
              </li>
            ))}
          </ul>
        </section>
      )}
      <DataTable
        label="Instrument types"
        data={data.types}
        columns={[
          ...columns,
          {
            id: "kitRoleAction",
            label: "Kit settings",
            value: () => "",
            render: (row) => (
              <Button variant="outline" size="sm" onClick={() => setEditingType(row)}>
                Change kit role
              </Button>
            ),
          },
        ]}
      />
      {editingType && (
        <WorkflowDialog
          action="setTypeKitRole"
          register={data}
          prefill={{ typeId: editingType.id, kitRole: editingType.kitRole }}
          close={() => setEditingType(null)}
        />
      )}
      {open && <WorkflowDialog action="createType" register={data} close={() => setOpen(false)} />}
    </main>
  );
}
