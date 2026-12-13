import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";

import { DataTable } from "../../../components/data-table.tsx";
import type { DataColumn } from "../../../components/data-table.tsx";
import { WorkflowDialog } from "../../../components/workflow-dialog.tsx";
import { registerQuery } from "../../../modules/equipment/presentation/register-query.ts";
import type { Register } from "../../../modules/equipment/presentation/register-query.ts";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions.ts";
export const Route = createFileRoute("/_protected/admin/reference")({
  beforeLoad: () => ensureAdmin(),
  loader: ({ context }) => context.queryClient.ensureQueryData(registerQuery),
  component: Reference,
});
const people: DataColumn<Register["people"][number]>[] = [
  { id: "name", label: "Person", value: (row) => row.name },
  { id: "email", label: "Email", value: (row) => row.email ?? "—" },
];
const projects: DataColumn<Register["projects"][number]>[] = [
  { id: "name", label: "Project", value: (row) => row.name },
  { id: "start", label: "Start", value: (row) => row.startsOn ?? "—" },
  { id: "end", label: "End", value: (row) => row.endsOn ?? "—" },
  { id: "notes", label: "Notes", value: (row) => row.notes ?? "" },
];
function Reference() {
  const { data } = useSuspenseQuery(registerQuery);
  const [action, setAction] = useState<"createPerson" | "createProject" | null>(null);
  return (
    <main>
      <h1>People and projects</h1>
      <section id="people" className="scroll-mt-16 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2>People</h2>
          <Button onClick={() => setAction("createPerson")}>Add person</Button>
        </div>
        <DataTable label="People" data={data.people} columns={people} />
      </section>
      <section id="projects" className="scroll-mt-16 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2>Projects</h2>
          <Button onClick={() => setAction("createProject")}>Add project</Button>
        </div>
        <DataTable label="Projects" data={data.projects} columns={projects} />
      </section>
      {action && (
        <WorkflowDialog
          key={action}
          action={action}
          register={data}
          close={() => setAction(null)}
        />
      )}
    </main>
  );
}
